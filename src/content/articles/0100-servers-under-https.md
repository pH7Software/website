---
title: "We are now running everything under HTTPS"
description: "How the 2017 HTTPS migration affected legacy pH7CMS Pro installations, with current documentation for self-hosted sites."
slug: "servers-under-https"
publishedAt: "2017-02-24T00:21:13Z"
updatedAt: "2027-01-02T00:00:00Z"
sourceType: "post"
sourceUrl: "https://ph7builder.com/servers-under-https/"
categories: ["News", "Problem"]
tags: ["https", "license key", "problem", "secure", "ssl"]
historical: true
featured: false
draft: false
---
In February 2017 we switched the project websites to HTTPS. Some pH7CMS Pro installations from versions 1.4.2 to 5.0 displayed the Classic edition after the change. The old licence service returned a different response.

The original instructions relied on a customer area that has been retired. If you maintain one of these installations, record the version and keep a backup of the files and database before making changes. See [what happened to the Pro licence key](/how-to-setup-ph7cms-pro-license-key/).

## Setting up a site today

Use the [server installation guide](/get-started/#production) and open your site at its HTTPS address. After signing in, follow a link from the homepage to a public page and check that the browser stays on the same domain and uses HTTPS. For a site that already has members, start with the [upgrade guide](/doc/).
