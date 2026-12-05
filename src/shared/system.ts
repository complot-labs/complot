export interface BusyState {
  /** How many things are working right now (sessions, terminals, jobs…). */
  readonly count: number;
}

export interface HostInfo {
  readonly pid: number;
  readonly startedAt: number;
  readonly sqliteVersion: string;
}

/** RPC contract of the system domain: host health and the busy count. */
export interface SystemDomain {
  methods: {
    info: { params: undefined; result: HostInfo };
    busy: { params: undefined; result: BusyState };
  };
  events: {
    busyChanged: BusyState;
  };
}
