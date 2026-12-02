import { source } from '@/lib/source';
import { createFromSource } from 'fumadocs-core/search/server';

// The static search index, exported as out/docs/search.json. Not under /api,
// which belongs to the app on the same host.
export const revalidate = false;

export const { staticGET: GET } = createFromSource(source, {
  language: 'english',
});
