export function writeReport(relativePath: string, text: string): boolean;
export function writeFixture(envName: string, relativePath: string, bytes: Uint8Array): boolean;
export function readFixture(relativePath: string): Uint8Array | null;
