import { lorem, randomSeed } from '@miso.ai/lorem';

export { randomSeed };

/**
 * Generate a lorem answer, in the manner of doggoganger's ask API.
 * Same seed yields the same answer.
 */
export function answer({
  seed = randomSeed(),
  format = 'markdown',
  sampling,
  languages = [],
  sources: sourceCount = [4, 6],
  cite_link = false,
  cite_start = '[',
  cite_end = ']',
} = {}) {
  const { fields, prng, utils } = lorem({ seed });
  const count = Array.isArray(sourceCount) ? prng.randomInt(...sourceCount) : sourceCount;
  const sources = [...Array(count).keys()].map(i => ({ url: `https://dummy.miso.ai/sources/${i + 1}` }));
  const citation = {
    link: !!cite_link,
    start: cite_start,
    end: cite_end,
    unused: utils.shuffle([...Array(count).keys()]),
  };
  const features = languages.length ? languages.map(language => `lang-${language}`) : undefined;
  return fields.answer({ sources, citation, format, sampling, features });
}
