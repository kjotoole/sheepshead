import type * as AcademyBundleModule from './academyBundle';

export type AcademyBundle = typeof AcademyBundleModule;

let cachedAcademyBundle: AcademyBundle | null = null;
let inFlightAcademyBundle: Promise<AcademyBundle> | null = null;

export function getCachedAcademyBundle(): AcademyBundle | null {
  return cachedAcademyBundle;
}

export function loadAcademyBundle(): Promise<AcademyBundle> {
  if (cachedAcademyBundle) {
    return Promise.resolve(cachedAcademyBundle);
  }
  if (inFlightAcademyBundle) {
    return inFlightAcademyBundle;
  }

  const request = import('./academyBundle')
    .then((mod) => {
      cachedAcademyBundle = mod;
      return mod;
    })
    .finally(() => {
      inFlightAcademyBundle = null;
    });

  inFlightAcademyBundle = request;
  return request;
}
