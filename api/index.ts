import app, { ensureDB } from '../server/src/app';

export default async function handler(req: any, res: any) {
  await ensureDB();
  return app(req, res);
}
