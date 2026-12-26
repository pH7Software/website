// Keep the simulated update ahead of the catalogue, even after a real release.
export function nextPatchRelease(product) {
  const [major, minor, patch] = product.version.split(".");
  const version = `${major}.${minor}.${Number(patch) + 1}`;
  const filename = `${product.id}-${version}.zip`;
  return {
    ...product,
    version,
    package: { ...product.package, filename, artifactKey: `${product.id}/${version}/${filename}` },
    previousPackages: [...(product.previousPackages ?? []), { version: product.version, package: product.package }],
  };
}
