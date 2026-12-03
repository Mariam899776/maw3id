import { createApp } from '../server/src/index.js';

// Vercel serverless entry: one function handling all /api/* requests.
// The app (and its DB pool) is created once per warm instance.
const appPromise = createApp(process.env.DATABASE_URL);

export default async function handler(req, res) {
  const app = await appPromise;
  return app(req, res);
}
