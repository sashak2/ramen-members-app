// The words on the card screens (2a–2f), from the App screens design.
// Plain functions with no React, so every case is easy to test in a table.
// The API decides WHAT is true (reward states, dates); this file only
// decides how to SAY it.
import type { MemberCard } from './api';

/** A banner: a bold title and a line of text. */
export interface Banner {
  title: string;
  text: string;
}

/** '1 stamp', '3 stamps'. */
export function stamps(n: number): string {
  return `${n} stamp${n === 1 ? '' : 's'}`;
}

/**
 * A 'YYYY-MM-DD' date as the design writes it: '2027-01-07' → 'Jan 7'.
 * timeZone 'UTC' on purpose: the text is a calendar date, not a moment, so
 * it must not move a day in a time zone west of UTC (like Vancouver).
 */
export function shortDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * The red banner at the top (2b–2d), or null when there is nothing to say.
 * Free ramen comes first: at 10 stamps it's the bigger news.
 */
export function rewardBanner(card: MemberCard): Banner | null {
  if (card.ramen === 'NEXT_VISIT') {
    return {
      title: 'Free ramen unlocked!',
      text: 'Ready from your next visit. Show this card when you order.',
    };
  }
  if (card.ramen === 'READY') {
    return {
      title: 'Free ramen ready',
      text:
        'Show this card when you order.' +
        // The API's toppingEndsWithCard = "an unused topping ends with
        // this card", which at full stamps means it goes on the ramen.
        (card.toppingEndsWithCard
          ? ' Your topping goes on the free ramen.'
          : ''),
    };
  }
  if (card.topping === 'NEXT_VISIT') {
    return {
      title: 'Free topping unlocked!',
      text: 'Ready from your next visit. Show this card when you order.',
    };
  }
  if (card.topping === 'READY') {
    return {
      title: 'Free topping ready',
      text: 'Show this card when you order and tell staff you want it.',
    };
  }
  return null;
}

/** The "+ Free topping" tag on the free-ramen banner (2d). */
export function showToppingTag(card: MemberCard): boolean {
  const ramenUnlocked = card.ramen === 'READY' || card.ramen === 'NEXT_VISIT';
  return ramenUnlocked && card.toppingEndsWithCard;
}

/** The pink line under the stamps: what comes next. */
export function nextText(card: MemberCard): string {
  // "Destructuring": takes three fields out of card into local names
  // (`stamps: n` renames it, because stamps() is already a function here).
  const { stamps: n, toppingAt, ramenAt } = card;
  if (n < toppingAt) {
    const left = toppingAt - n;
    return `${left} more ${left === 1 ? 'stamp' : 'stamps'} for a free topping`;
  }
  if (n === ramenAt - 1 && card.toppingEndsWithCard) {
    return '1 more stamp unlocks free ramen. Topping still unused? It can go on the free ramen.';
  }
  if (n < ramenAt) {
    const used = card.topping === 'USED' ? 'Free topping used · ' : '';
    const left = ramenAt - n;
    return `${used}${left} more ${left === 1 ? 'stamp' : 'stamps'} for free ramen`;
  }
  return 'Card full. Using the free ramen starts a new card.';
}

/** The amber banner (2f), or null. */
export function resetBanner(card: MemberCard): Banner | null {
  if (card.resetsOn === null) return null;
  return {
    title: `Your card resets on ${shortDate(card.resetsOn)}`,
    text: `Visit before then to keep your ${stamps(card.stamps)}. Every visit restarts the ${card.cardInactiveDays} days.`,
  };
}

/** The big red banner on the day of a free ramen (2e). No time (decided 2026-12-11). */
export const NEW_CARD_BANNER: Banner = {
  title: 'Enjoy your free ramen!',
  text: 'Used today. Your new card has started.',
};

/** Screen 7: "Your card was reset" (shown once). */
export function wasResetMessage(card: MemberCard): Banner {
  return {
    title: 'Your card was reset',
    text: `You hadn’t visited for ${card.cardInactiveDays} days, so your card started again from 0.`,
  };
}

/** The "How rewards work" sheet's last line: "a month" when it's 30 days. */
export function warningLead(days: number): string {
  return days === 30 ? 'a month' : `${days} ${days === 1 ? 'day' : 'days'}`;
}
