export const productPreviews = [
  {
    id: "dating",
    exampleLabel: "Travel dating",
    tabLabel: "Social dating",
    productName: "Nomad Connections",
    productMark: "NC",
    designId: "field-notes",
    memberPreview: {
      section: "Discover",
      context: "Berlin to Lisbon",
      member: "Lina, 31",
      bio: "New in town. Always up for a long walk and a good bakery.",
      firstTag: "Slow travel",
      secondTag: "Photography",
      action: "View profile",
    },
    memberStory: "Help singles who live between cities meet along the way.",
    prompt: "Build a dating site for adults moving between cities. Let travellers share a destination and month with chosen members, find someone whose dates overlap and start a conversation. Keep exact itineraries private. When plans change, let members update their destination. Test whether travellers would pay for a city guide after a useful introduction.",
    features: ["Profiles", "Travel plans", "Discovery", "Messaging"],
    ctaLabel: "Follow the staging walkthrough",
    href: "/build/nomad-connections/",
  },
  {
    id: "community",
    exampleLabel: "Photo walks",
    tabLabel: "Social network",
    productName: "Common Ground",
    productMark: "CG",
    designId: "field-notes",
    memberPreview: {
      section: "Member directory",
      context: "Lisbon photo club",
      member: "Lina M.",
      bio: "I photograph the city at walking pace. I’m putting together a Sunday photo walk for beginners.",
      firstTag: "Film photography",
      secondTag: "Photo walks",
      action: "View member",
    },
    memberStory: "Give local creatives a place to share work and meet up.",
    prompt: "Build a photo club for beginners who want company on Sunday walks. Let a member post a photo, find a local group and agree on a walk in a private conversation. Next week, invite participants to share a favourite shot with the group. Test whether a local studio would sponsor a monthly photo challenge.",
    features: ["Activity feed", "Groups", "Events", "Member controls"],
    ctaLabel: "See the guided path",
    href: "/vibe-coders/",
  },
  {
    id: "matchmaking",
    exampleLabel: "Private matchmaking",
    tabLabel: "Matchmaking",
    productName: "Sincere",
    productMark: "SI",
    designId: "private-introductions",
    memberPreview: {
      section: "Introductions",
      context: "Private profile",
      member: "Lina, 31",
      bio: "I’m looking for a long-term relationship and someone who values curiosity and a quiet Sunday.",
      firstTag: "Long-term",
      secondTag: "Shared interests",
      action: "Review introduction",
    },
    memberStory: "Give each member a thoughtful, private introduction.",
    prompt: "Build a private matchmaking service for busy professionals. A matchmaker proposes one introduction at a time. Both people must accept before either sees contact details. Let each person privately tell the matchmaker what to change for next time. Test whether clients would pay for a monthly shortlist.",
    features: ["Applications", "Private profiles", "Introductions", "Concierge notes"],
    ctaLabel: "Create this blueprint",
    href: "/build/",
  },
] as const;

export type ProductPreviewId = (typeof productPreviews)[number]["id"];

export const exampleBuildIdeas = [
  ...productPreviews.map(({ exampleLabel, prompt, id }) => ({ label: exampleLabel, idea: prompt, concept: id })),
  {
    label: "Fitness dating",
    concept: "dating",
    idea: "Build a dating site for runners who struggle to find someone at their pace. Match by broad area, pace and free mornings. Let two people suggest a public meeting spot privately and plan another run. Keep home routes hidden. Test whether a running shop would sponsor a monthly group run.",
  },
  {
    label: "Alumni mentoring",
    concept: "community",
    idea: "Build a private alumni network for graduates changing careers. Let a graduate find a volunteer by skill and request one CV review. A mentor can decline or offer a follow-up next week. Test whether the alumni association would fund a second cohort based on completed reviews.",
  },
  {
    label: "Digital nomads",
    concept: "community",
    idea: "Build a community for remote workers who miss having colleagues. Let members find a local coworking group, arrange a morning session and agree on the next one. Test whether a workspace would pay for a clearly labelled listing after a trial session.",
  },
] as const satisfies readonly { label: string; idea: string; concept: ProductPreviewId }[];

export const productPreviewBuildUrl = (id: ProductPreviewId) => `/build/?concept=${id}#visual-direction`;
