// ALL COPY IS DRAFT until Augustine signs it off (brief §8).
const draft = (text) => ({ text, source: 'draft' });

export const journeyCopy = {
  pageTitle: draft('The way to the toddy shop'),
  chapters: {
    dusk: draft('Somewhere in Kerala, the evening begins.'),
    tapper: draft('High in the palms, the day’s toddy is gathered by hand.'),
    sap: draft('Fresh, cloudy, alive.'),
    shop: draft('The toddy shop. Everyone has a seat.'),
    table: draft('Poured slowly. Shared generously.'),
    doorway: draft('A hidden doorway.'),
  },
  end: {
    headline: draft('NEW YORK. MEET KERALA.'),
    primaryCta: draft('JOIN THE LAUNCH LIST'),
    secondaryCta: draft('EXPLORE THE STORY'),
  },
  skipLink: draft('Skip the journey'),
};
