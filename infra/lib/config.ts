// The two copies of the app. "as const" makes TypeScript treat these
// as exact values ('dev' | 'prod'), not just any string.
export const STAGES = ['dev', 'prod'] as const;

// A type made from the list above: a Stage can only be 'dev' or 'prod'.
export type Stage = (typeof STAGES)[number];

// All member data stays in Canada.
export const REGION = 'ca-central-1';

// The GitHub repository that may deploy (step 13). GitHub puts these values
// in the OIDC token. The ids are GitHub's fixed numbers for the owner and the
// repo: a rename keeps them, and a new repo with the same name gets new ones.
// They are public (anyone can read them from the GitHub API), so they can live here.
export const GITHUB_REPO = {
  owner: 'sashak2',
  ownerId: '242310861',
  name: 'ramen-members-app',
  repoId: '1485141394',
};
