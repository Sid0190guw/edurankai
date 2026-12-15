// SESSION MODE CANNOT SERVE THIS SITE. TRANSACTION MODE CAN.
//
// Supabase's pooler answers on two ports with the same host, user and password: 6543 is transaction
// mode, 5432 is session mode. In session mode every client connection holds a server connection
// for as long as it is open, and the pool allows only a handful. Every warm Vercel instance keeps up
// to POOL_MAX connections (src/lib/db/index.ts), so a few instances fill it, and every new
// connection after that is refused with "(EMAXCONNSESSION) max clients reached in session mode".
// On 2026-12-14/15 that is what took sign-in down ("Sign-in is temporarily unavailable"): the
// production DATABASE_URL pointed at port 5432.
//
// The client in src/lib/db/index.ts is written for transaction mode (prepare: false, no session
// SET, timeouts in the startup packet), so a Supabase pooler address on 5432 is moved to 6543.
// Nothing else is touched: the password is never decoded or re-encoded, only ":5432" after the
// pooler host is replaced. Set DATABASE_KEEP_SESSION_MODE=1 to opt out deliberately.

const POOLER_ON_SESSION_PORT = /(@[A-Za-z0-9.-]+\.pooler\.supabase\.com):5432(?=[/?#]|$)/i;

export function transactionPoolerUrl(url: string, keepSessionMode = false): { url: string; switched: boolean } {
  if (!url || keepSessionMode) return { url, switched: false };
  if (!POOLER_ON_SESSION_PORT.test(url)) return { url, switched: false };
  return { url: url.replace(POOLER_ON_SESSION_PORT, '$1:6543'), switched: true };
}
