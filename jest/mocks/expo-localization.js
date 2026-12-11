// Stand-in for expo-localization. Tests set the phone's languages with __setLocales.
const ENGLISH = [{ languageTag: 'en-US', languageCode: 'en' }];
let locales = ENGLISH;

module.exports = {
  getLocales: jest.fn(() => locales),
  __setLocales(next) {
    locales = next;
  },
  __reset() {
    locales = ENGLISH;
  },
};
