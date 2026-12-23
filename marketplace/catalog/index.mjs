import communityEventsMini from "./community-events-mini.json" with { type: "json" };
import communityPolls from "./community-polls.json" with { type: "json" };
import memberActivation from "./member-activation.json" with { type: "json" };
import membershipReconciliation from "./membership-reconciliation.json" with { type: "json" };
import moderationCasework from "./moderation-casework.json" with { type: "json" };
import releaseRehearsal from "./release-rehearsal.json" with { type: "json" };

// Keep this registry as the single reviewed entry point for both the public
// catalogue and the payment Worker. Adding a manifest here makes it visible to
// both without duplicating product imports across two runtimes.
export const productManifests = Object.freeze([
  communityEventsMini,
  communityPolls,
  memberActivation,
  membershipReconciliation,
  moderationCasework,
  releaseRehearsal,
]);
