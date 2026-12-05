// Count resolver calls, even if the caller catches a failed import. The normal
// pnpm test loader mounts a real Truesight, which would hide an eager import.
let requests;
export function initialize(counter) { requests = counter; }
export function resolve(specifier, context, nextResolve) {
  if (specifier.includes("/truesight/")) Atomics.add(requests, 0, 1);
  return nextResolve(specifier, context);
}
