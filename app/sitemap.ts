import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

const BASE_URL = 'https://lamt.net';

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: `${BASE_URL}/`,
      lastModified: '2026-12-10',
      changeFrequency: 'weekly',
      priority: 1,
    },
    {
      url: `${BASE_URL}/about`,
      lastModified: '2026-12-10',
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/archive`,
      lastModified: '2026-12-10',
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/rules`,
      lastModified: '2026-12-10',
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/faq`,
      lastModified: '2026-12-10',
      changeFrequency: 'monthly',
      priority: 0.8,
    },
    {
      url: `${BASE_URL}/sponsorships`,
      lastModified: '2026-12-10',
      changeFrequency: 'monthly',
      priority: 0.8,
    },
  ];
}
