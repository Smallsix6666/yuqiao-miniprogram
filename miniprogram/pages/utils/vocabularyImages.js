const VOCABULARY_IMAGE_PREFIX = 'cloud://YOUR_CLOUDBASE_ENV_ID.636c-YOUR_CLOUDBASE_ENV_ID-1384665488/vocabulary-images/';

const PINYIN_MARKS = {
  'ā': 'a', 'á': 'a', 'ǎ': 'a', 'à': 'a',
  'ē': 'e', 'é': 'e', 'ě': 'e', 'è': 'e',
  'ī': 'i', 'í': 'i', 'ǐ': 'i', 'ì': 'i',
  'ō': 'o', 'ó': 'o', 'ǒ': 'o', 'ò': 'o',
  'ū': 'u', 'ú': 'u', 'ǔ': 'u', 'ù': 'u',
  'ǖ': 'u', 'ǘ': 'u', 'ǚ': 'u', 'ǜ': 'u', 'ü': 'u',
  'ń': 'n', 'ň': 'n', 'ǹ': 'n', 'ḿ': 'm'
};

function pronunciationToSlug(pronunciation) {
  return String(pronunciation || '')
    .split('')
    .map(character => PINYIN_MARKS[character] || character)
    .join('')
    .replace(/[^a-zA-Z]/g, '')
    .toLowerCase();
}

function getVocabularyImageFileID(item = {}) {
  const slug = pronunciationToSlug(item.pronunciation);
  return slug ? `${VOCABULARY_IMAGE_PREFIX}${slug}.jpg` : '';
}

module.exports = {
  VOCABULARY_IMAGE_PREFIX,
  pronunciationToSlug,
  getVocabularyImageFileID
};
