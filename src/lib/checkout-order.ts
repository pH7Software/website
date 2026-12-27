export type PendingCheckout = { orderId: string; idempotencyKey: string };

export const checkoutStorageKey = (productId: string, version: string, orderId: string) =>
  `marketplace:${productId}:${version}:${orderId}`;

// The original checkout stored one order per version. Keep those returns working
// while allowing multiple approvals for the same release in a single tab.
export function findCheckout(storage: Storage, productId: string, orderId: string) {
  const prefix = `marketplace:${productId}:`;
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (!key?.startsWith(prefix)) continue;
    const [version] = key.slice(prefix.length).split(":");
    if (!/^\d+\.\d+\.\d+$/u.test(version)) continue;
    if (key !== prefix + version && key !== checkoutStorageKey(productId, version, orderId)) continue;
    try {
      const pending: PendingCheckout | null = JSON.parse(storage.getItem(key) ?? "null");
      if (pending?.orderId === orderId && typeof pending.idempotencyKey === "string"
        && /^[a-f0-9-]{36}$/u.test(pending.idempotencyKey)) {
        return { ...pending, key, filename: `${productId}-${version}.zip` };
      }
    } catch {
      // A damaged entry must not hide another pending order.
      continue;
    }
  }
  return null;
}
