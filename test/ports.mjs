// ports.mjs — the port each server test listens on, in one place so two tests never pick the same
// one (node --test runs the files at once). None is 8080, where a running server may be.
export const PORTS = { workers: 18080, adminLocal: 18081, stop: 18082, access: 18083 };
