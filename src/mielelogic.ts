// Minimal client for the MieleLogic API (the one behind mielelogic.com and the app).

const TOKEN_URL = "https://sec.mielelogic.com/v7/token";
const API = "https://api.mielelogic.com/v7";
const CLIENT_ID = "YV1ZAQ7BTE9IT2ZBZXLJ"; // public prod client id from the web app

export type MachineKind = "washer" | "dryer";
export type MachineStatus = "idle" | "busy" | "unknown";

export interface Machine {
  number: number;
  name: string;
  kind: MachineKind;
  status: MachineStatus;
  /** Minutes remaining, parsed from "Time left: 43 min." / "Busy for: 12 min." */
  minutesLeft: number | null;
  text: string;
  raw: RawMachineState;
}

export interface Laundry {
  number: number;
  name: string;
  address: string;
  machines: Machine[];
  error?: string;
}

export interface RawMachineState {
  LaundryNumber: number;
  GroupNumber: number;
  UnitName: string;
  MachineSymbol: number; // 0 = washer, 1 = dryer
  MachineColor: number; // 1 = idle (green), 2 = busy
  Text1: string;
  Text2: string;
  MachineType: string;
  MachineNumber: number;
}

interface AccessibleLaundry {
  LaundryNumber: string;
  Name: string;
  Address: string;
}

/** Somewhere to keep the session across restarts (on Vercel: the Runtime Cache). */
export interface Store {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown, opts: { ttl: number }): Promise<void>;
}

interface Session {
  token: string;
  refresh: string | null;
  expiresAt: number;
}

export class MieleLogic {
  private session: Session | null = null;
  private laundries: AccessibleLaundry[] | null = null;

  constructor(
    private username: string,
    private password: string,
    private country = "DA",
    private store: Store | null = null,
  ) {}

  static fromEnv(store: Store | null = null): MieleLogic {
    const { MIELE_USER, MIELE_PASS, MIELE_COUNTRY } = process.env;
    if (!MIELE_USER || !MIELE_PASS) throw new Error("Set MIELE_USER and MIELE_PASS in .env");
    return new MieleLogic(MIELE_USER, MIELE_PASS, MIELE_COUNTRY ?? "DA", store);
  }

  private async load<T>(key: string): Promise<T | null> {
    try {
      return ((await this.store?.get(key)) as T) ?? null;
    } catch {
      return null; // a cache outage must not break anything
    }
  }

  private async save(key: string, value: unknown, ttl: number) {
    try {
      await this.store?.set(key, value, { ttl });
    } catch {}
  }

  private tokenInFlight: Promise<string> | null = null;

  /** Single-flight: concurrent callers share one token request. */
  private token(): Promise<string> {
    this.tokenInFlight ??= this.getToken().finally(() => (this.tokenInFlight = null));
    return this.tokenInFlight;
  }

  /** Access token from memory or the store; else renew it with the refresh token; else log in. */
  private async getToken(): Promise<string> {
    const valid = (s: Session | null) => s && Date.now() < s.expiresAt;
    if (!valid(this.session)) this.session = (await this.load<Session>("session")) ?? this.session;
    if (valid(this.session)) return this.session!.token;
    const refresh = this.session?.refresh;
    if (refresh) {
      try {
        return await this.requestToken({ grant_type: "refresh_token", refresh_token: refresh, client_id: CLIENT_ID });
      } catch {} // expired or revoked: fall back to a full login
    }
    return this.requestToken({
      grant_type: "password",
      username: this.username.replace(/\s+/g, ""),
      password: this.password,
      client_id: CLIENT_ID,
      scope: this.country,
    });
  }

  private async requestToken(params: Record<string, string>): Promise<string> {
    console.log(`miele: token via ${params.grant_type}`);
    const res = await fetch(TOKEN_URL, { method: "POST", body: new URLSearchParams(params) });
    if (!res.ok) throw new Error(`MieleLogic ${params.grant_type} failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { access_token: string; expires_in: number; refresh_token?: string };
    // access tokens last 15 min; renew a minute early
    this.session = { token: data.access_token, refresh: data.refresh_token ?? null, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
    // keep the refresh token around after the access token expires (it lives longer)
    await this.save("session", this.session, 24 * 3600);
    return this.session.token;
  }

  private async get<T>(path: string, retried = false): Promise<T> {
    const token = await this.token();
    const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401 && !retried) {
      // token rejected: mark it expired here and in the store, so the next try renews it
      this.session = this.session && { ...this.session, expiresAt: 0 };
      await this.save("session", this.session, 24 * 3600);
      return this.get<T>(path, true);
    }
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  async listLaundries(): Promise<AccessibleLaundry[]> {
    this.laundries ??= await this.load<AccessibleLaundry[]>("laundries");
    if (!this.laundries) {
      const d = await this.get<{ AccessibleLaundries: AccessibleLaundry[] }>("/accounts/Details");
      this.laundries = d.AccessibleLaundries;
      await this.save("laundries", this.laundries, 24 * 3600);
    }
    return this.laundries;
  }

  async laundryStates(laundryNumber: number | string, attempts = 2): Promise<RawMachineState[]> {
    const d = await this.get<{ MachineStates: RawMachineState[]; ResultOK: boolean; ResultText: string }>(
      `/Country/${this.country}/Laundry/${laundryNumber}/laundrystates?language=en`,
    );
    if (!d.ResultOK) {
      // the backend occasionally throws a transient .NET null-ref; retry once
      if (attempts > 1) {
        await Bun.sleep(500);
        return this.laundryStates(laundryNumber, attempts - 1);
      }
      throw new Error(`laundrystates ${laundryNumber}: ${d.ResultText}`);
    }
    return d.MachineStates;
  }

  /** One laundry with parsed machine states, or null if the account can't see it. */
  async laundry(laundryNumber: number | string): Promise<Laundry | null> {
    const l = (await this.listLaundries()).find((l) => String(l.LaundryNumber) === String(laundryNumber));
    if (!l) return null;
    const machines = (await this.laundryStates(l.LaundryNumber)).map(parseMachine);
    return { number: Number(l.LaundryNumber), name: l.Name, address: l.Address, machines };
  }

  /** All accessible laundries with parsed machine states (sequential: the backend dislikes bursts). */
  async all(): Promise<Laundry[]> {
    const out: Laundry[] = [];
    for (const l of await this.listLaundries()) {
      let machines: Machine[] = [];
      let error: string | undefined;
      try {
        machines = (await this.laundryStates(l.LaundryNumber)).map(parseMachine);
      } catch (e) {
        error = (e as Error).message;
      }
      out.push({ number: Number(l.LaundryNumber), name: l.Name, address: l.Address, machines, error });
    }
    return out;
  }
}

export function parseMachine(m: RawMachineState): Machine {
  const text = [m.Text1, m.Text2].filter(Boolean).join(" ").trim();
  const min = text.match(/(\d+)\s*min/i);
  const status: MachineStatus =
    m.MachineColor === 1 || /^idle/i.test(m.Text1) ? "idle" : m.MachineColor === 2 ? "busy" : "unknown";
  return {
    number: m.MachineNumber,
    name: m.UnitName,
    kind: m.MachineSymbol === 1 ? "dryer" : "washer",
    status,
    minutesLeft: min ? Number(min[1]) : null,
    text,
    raw: m,
  };
}
