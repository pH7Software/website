---
title: "pH7Builder 20.2.0"
description: "Visitors can compare plans before joining. Members can report messages and see who wrote to them in the inbox."
slug: "release-notes-20-2-0"
publishedAt: "2026-12-24T08:48:26Z"
example:
  title: "Sunday’s meeting point"
  body: "Send “Café at 9 ☕” to another test account. Check the accent, emoji and sender in the inbox preview, then open the message and check the unread count."
sourceType: "release"
releaseStatus: "published"
sourceUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.2.0/docs/RELEASE_NOTES_20.2.0.md"
categories: ["Release notes"]
tags: ["Release", "pH7Builder 20.2.0"]
historical: false
featured: false
draft: false
---
This release improves everyday community operations, private messaging and
security. It also makes it easier to install official extensions using the
existing Module Manager.

## What changed

- Private messaging uses the selected mailbox for actions and links, shows
  the correct correspondent, preserves Unicode in message previews and
  counts unread messages correctly. Members can report received messages.
- Administrators can prepare a verified module ZIP through the core CLI, find
  official extensions and optionally review revenue readiness. New
  installations can discover the Marketplace after the first week.
- Profile discovery works with private messaging disabled, empty searches
  remain editable, and signup links are easier to share.
- Visitors can review enabled paid membership plans before signup; checkout
  remains available only to authenticated members.
- Security and reliability improvements cover authentication, member data
  access and comment handling. Application and installer dependency locks
  include security updates.
- The release gate checks PHP 8.3 through 8.5, supported MySQL versions,
  installation, migration, backup restoration, packaging and member journeys.

## Upgrading

PHP 8.3 through 8.5 and MySQL 8.0 or newer remain supported. No database
schema migration is required from 20.1.0. Check the
[upgrade guide](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.2.0/docs/UPGRADING.md#2020-from-201x) and the supported versions of
any optional modules before deploying. For new installations, download the
versioned ZIP and checksum and follow the [Quick Start](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.2.0/docs/QUICK_START.md).
