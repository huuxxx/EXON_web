import { NextApiRequest, NextApiResponse } from 'next';
import { incrementPageView, RequestStateError } from '@/util/db';

export default async function incr(req: NextApiRequest, res: NextApiResponse): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).send('use POST');
    return;
  }
  if (req.headers['content-type'] !== 'application/json') {
    res.status(400).send('must be json');
    return;
  }

  const slug: unknown = req.body?.slug;
  if (typeof slug !== 'string' || !slug) {
    res.status(400).send('Slug not found');
    return;
  }

  try {
    await incrementPageView(slug);
    res.status(202).end();
  } catch (error) {
    if (!(error instanceof RequestStateError)) throw error;
    res.status(503).send('Service unavailable');
  }
}
