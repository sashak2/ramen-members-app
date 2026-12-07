// The two copies of the app. "as const" makes TypeScript treat these
// as exact values ('dev' | 'prod'), not just any string.
export const STAGES = ['dev', 'prod'] as const;

// A type made from the list above: a Stage can only be 'dev' or 'prod'.
export type Stage = (typeof STAGES)[number];

// All member data stays in Canada.
export const REGION = 'ca-central-1';
