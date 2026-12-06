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

export class MieleLogic {
  private token: string | null = null;
  private expiresAt = 0;
  private laundries: AccessibleLaundry[] | null = null;

  constructor(
    private username: string,
    private password: string,
    private country = "DA",
  ) {}

  static fromEnv(): MieleLogic {
    const { MIELE_USER, MIELE_PASS, MIELE_COUNTRY } = process.env;
    if (!MIELE_USER || !MIELE_PASS) throw new Error("Set MIELE_USER and MIELE_PASS in .env");
    return new MieleLogic(MIELE_USER, MIELE_PASS, MIELE_COUNTRY ?? "DA");
  }

  private loginInFlight: Promise<string> | null = null;

  /** Single-flight: concurrent callers share one login request. */
  private login(): Promise<string> {
    this.loginInFlight ??= this.doLogin().finally(() => (this.loginInFlight = null));
    return this.loginInFlight;
  }

  private async doLogin(): Promise<string> {
    const body = new URLSearchParams({
      grant_type: "password",
      username: this.username.replace(/\s+/g, ""),
      password: this.password,
      client_id: CLIENT_ID,
      scope: this.country,
    });
    const res = await fetch(TOKEN_URL, { method: "POST", body });
    if (!res.ok) throw new Error(`MieleLogic login failed: ${res.status} ${await res.text()}`);
    const data = (await res.json()) as { access_token: string; expires_in: number };
    this.token = data.access_token;
    // refresh a minute early
    this.expiresAt = Date.now() + (data.expires_in - 60) * 1000;
    return this.token;
  }

  private async get<T>(path: string, retried = false): Promise<T> {
    const token = this.token && Date.now() < this.expiresAt ? this.token : await this.login();
    const res = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
    if (res.status === 401 && !retried) {
      this.token = null;
      return this.get<T>(path, true);
    }
    if (!res.ok) throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
    return (await res.json()) as T;
  }

  async listLaundries(): Promise<AccessibleLaundry[]> {
    if (!this.laundries) {
      const d = await this.get<{ AccessibleLaundries: AccessibleLaundry[] }>("/accounts/Details");
      this.laundries = d.AccessibleLaundries;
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
