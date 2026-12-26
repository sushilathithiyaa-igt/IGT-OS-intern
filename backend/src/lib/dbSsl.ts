// How the server speaks to the database. In production always encrypted. With DATABASE_CA_CERT (the certificate the database host offers, as text or base64) the other side is also checked, so nobody in between can pose as the database.
export function dbSsl(env: NodeJS.ProcessEnv = process.env): false | { rejectUnauthorized: boolean; ca?: string } {
  if (env.NODE_ENV !== 'production') return false;
  const cert = env.DATABASE_CA_CERT; if (!cert) return { rejectUnauthorized: false };
  return { rejectUnauthorized: true, ca: cert.includes('BEGIN CERTIFICATE') ? cert.replace(/\\n/g, '\n') : Buffer.from(cert, 'base64').toString('utf8') };
}
