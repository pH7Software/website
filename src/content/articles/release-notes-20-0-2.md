---
title: "pH7Builder 20.0.2"
description: "pH7Builder 20.0.2 restores installation and removal of optional modules from the administration panel."
slug: "release-notes-20-0-2"
publishedAt: "2026-12-05T20:26:01Z"
example:
  title: "Trying an optional module"
  body: "Install a module on a test copy of the club, open its first page, then remove it through the admin panel."
sourceType: "release"
releaseStatus: "published"
sourceUrl: "https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.0.2/docs/RELEASE_NOTES_20.0.2.md"
categories: ["Release notes"]
tags: ["Release", "pH7Builder 20.0.2"]
historical: false
featured: false
draft: false
---
pH7Builder 20.0.2 restores installation and removal of optional modules from
the administration panel. The installer also updates Smarty to 5.9.1 for
upstream security fixes.

- Optional modules without a custom XML route now generate working links and
  form destinations through the existing module router.
- The module manager validates folder identifiers before building paths to module
  configuration, setup SQL, routes and installation instructions.
- The release feed is verified over HTTPS against the file in the published tag.

## Upgrading from 20.0.1

There is no database migration. The schema remains `1.6.7`, and PHP 8.3 through
8.5 remain supported. Follow the [upgrade guide](https://github.com/pH7Software/pH7-Social-Dating-CMS/blob/v20.0.2/docs/UPGRADING.md#2002-maintenance-and-security-patch)
and deploy the complete package to staging before upgrading a live site.
