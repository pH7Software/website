---
title: "pH7Builder 20.3.0"
description: "Change your homepage headings and button colours without editing your theme. Check how many new members hear back in their first week."
slug: "release-notes-20-3-0"
publishedAt: "2026-12-28T08:00:10Z"
example:
  preview: "buttons"
  title: "A homepage for walkers"
  body: "Change the signup label to “Join the club” in General → Visitor headings. Pick a button colour in Customisation, then preview the page on your phone before publishing."
sourceType: "release"
releaseStatus: "published"
sourceUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.3.0/docs/RELEASE_NOTES_20.3.0.md"
categories: ["Release notes"]
tags: ["Release", "pH7Builder 20.3.0"]
historical: false
featured: false
draft: false
---
## What changed

**What happens after someone joins?** With Mail enabled, the admin dashboard
counts new members who sent a first message and heard back in their first week.
Compare two complete signup weeks without reading anyone’s messages.

- Edit the homepage headings and sign-in and signup labels for each language
  in **General → Visitor headings**. Set button colours in **Customisation**.
  The preview and published design use the same readable button colours.
- Try a different layout, logo or cover in [Smart Design Studio](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.3.0/docs/SMART_DESIGN_STUDIO.md).
  Save a private draft, preview it on a phone or desktop, then publish or
  restore the previous appearance. The editor is optional.
- Check which members still need approval on the admin dashboard.
- Review upcoming membership expiries and check the starting plan’s message
  permissions before inviting members. [Membership payments](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.3.0/docs/PAYMENT_INTEGRATIONS.md)
  are one-time purchases. PayPal is the supported checkout. Stripe stays disabled.
- Launch readiness reports email delivery settings and interrupted scheduled
  jobs. Members can keep an unsent draft when a send fails.
- This release includes profile privacy fixes, account activation corrections
  and a safeguard against deleting saved module data when staging a second copy.

## Upgrading

The supported PHP range is 8.3 through 8.5. Use MySQL 8.4 LTS for a new site.
Upgrading from 20.2.0 needs no schema migration. Restore a backup on staging,
check your theme and optional modules, and follow the
[upgrade guide](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.3.0/docs/UPGRADING.md#2030-from-202x). For a fresh installation, use
the versioned ZIP and its checksum in the [Quick Start](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.3.0/docs/QUICK_START.md).
