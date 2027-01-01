type Approval = { orderId: string };
type Callbacks = {
  onApprove(data: Approval): void;
  onCancel(): void;
  onError(): void;
};

type PayPalSdk = {
  createInstance(options: { clientId: string; components: string[]; pageType: string }): Promise<{
    findEligibleMethods(options: { currencyCode: string }): Promise<{ isEligible(method: string): boolean }>;
    createPayPalOneTimePaymentSession(callbacks: Callbacks): {
      start(options: { presentationMode: "auto" }, order: Promise<Approval>): Promise<void>;
    };
  }>;
};

export async function loadPayPalSessionFactory(clientId: string) {
  const script = document.createElement("script");
  script.src = "https://www.sandbox.paypal.com/web-sdk/v6/core";
  await new Promise<void>((resolve, reject) => {
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("PayPal SDK unavailable"));
    document.head.append(script);
  });
  const sdk = (window as Window & { paypal?: PayPalSdk }).paypal;
  if (!sdk) return null;
  const instance = await sdk.createInstance({ clientId, components: ["paypal-payments"], pageType: "checkout" });
  const methods = await instance.findEligibleMethods({ currencyCode: "USD" });
  if (!methods.isEligible("paypal")) return null;
  return (callbacks: Callbacks) => instance.createPayPalOneTimePaymentSession(callbacks);
}
