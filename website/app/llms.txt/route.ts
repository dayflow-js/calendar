import { defaultLanguage } from '@/lib/i18n';
import { SITE_URL } from '@/lib/site';
import { source } from '@/lib/source';

export const revalidate = false;

/**
 * The docs index for model-readable consumption.
 *
 * Two things this used to get wrong. The links were site-relative, which is
 * useless in a file whose whole point is being read away from the site. And
 * pages without a frontmatter `description` interpolated as the literal string
 * `undefined` -- 27 of the 38 lines said it -- so the file advertised missing
 * metadata to anything that read it. Descriptions are now filled in; the
 * fallback keeps a future gap from printing `undefined` again.
 *
 * Worth being clear about what this file buys: Google's own guidance on
 * generative AI features says to skip "unnecessary AI text files (like
 * llms.txt)". It is kept because it is cheap and correct, not because it ranks.
 */
export function GET() {
  const lines: string[] = ['# Documentation', ''];

  for (const page of source.getPages(defaultLanguage)) {
    const url = `${SITE_URL}${page.url}`;
    const { title, description } = page.data;

    lines.push(
      description
        ? `- [${title}](${url}): ${description}`
        : `- [${title}](${url})`
    );
  }

  return new Response(lines.join('\n'));
}
