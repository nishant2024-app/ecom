# 20 · Hosting and costs, explained

Plain answers to: *what do I have to pay for, where should I host, and what will it cost?* Prices were checked in **November 2026** and **change often** (and many providers show a cheap first-term price that rises at renewal). Treat every number here as a guide, and confirm on the provider's checkout page before you pay. Where a number is my estimate rather than a published price, it says so.

For the step-by-step setup see [DEPLOYMENT.md](../DEPLOYMENT.md).

## 1. What actually needs hosting

| Piece | What it is | Where it runs | Cost |
|---|---|---|---|
| The shop, the API, the admin, the database, the background worker | One program set (Docker) | **One small server (a VPS)** | The main cost |
| Product photos | Image files | Cloudflare R2 (or the same server's disk) | Free for a small shop |
| Domain name | `yourshop.in` | A domain registrar | About ₹600 to ₹1,600 a year |
| HTTPS certificate | The padlock | Let's Encrypt (installed on the server) | Free |
| Sign-in | "Sign in with Google" | Google | Free |
| Payments | Cashfree | Cashfree | A fee on each sale (section 6) |
| Order emails | "Your order shipped" | Resend or Brevo | Free at small volume |
| Maps and address lookup | Pin on a map, "use my location" | OpenStreetMap services | Free for light use |
| Page translation | The language picker | Google Translate, in the visitor's browser | Free (see the note in section 8) |
| Couriers | Delivery | Shiprocket, Delhivery and similar | Per parcel, paid by you or the customer |

There is **no separate database bill, no per-visitor bill and no SMS bill**: the database runs on the same server, sign-in is Google only, and the shop does not send text messages.

## 2. Where to host the server

A "VPS" is a small computer you rent that runs 24 hours a day. You need **Ubuntu 24.04, at least 2 CPU cores and 4 GB of memory** (8 GB is more comfortable), in a location close to your customers: **India (Mumbai or Bangalore) or Singapore**. A server in Europe works but every page is slower for Indian visitors.

| Provider | Typical plan | Price (checked Nov 2026) | Good for | Watch out for |
|---|---|---|---|---|
| **Hostinger** (KVM 2) | 2 vCPU, 8 GB RAM, 100 GB SSD | About **₹799 a month** on the first term, about **₹1,199 on renewal**, plus GST. Sources disagree, so check at checkout | Indian billing and GST invoices, simple panel, plenty of memory | Renewal is higher than the headline; choose an India or Singapore location |
| **Hetzner** (CAX11 ARM or CX23) | 2 vCPU, 4 GB RAM, 40 GB SSD | About **€5.5 to €6 a month** (the price was raised in June 2026) | Cheapest for the power | Servers are mostly in Europe/US (check for Singapore); in autumn 2026 some cheap plans were temporarily unavailable to order |
| **DigitalOcean** (Bangalore) | 2 vCPU, 4 GB RAM | About **$24 to $28 a month** | Indian location, polished, includes 4 TB of traffic | Costs several times more than Hostinger or Hetzner |
| **Oracle Cloud "Always Free"** | ARM server | **₹0**, but the free allowance was reported cut to 2 cores and 12 GB in 2026, and idle free servers can be reclaimed | Trying things out | Not a base for a real shop: the terms keep changing |
| Shared web hosting (for example Hostinger Single) | n/a | Cheap | n/a | **Cannot run this shop** (no Docker, no PostgreSQL, no background worker) |

**My recommendation when you can spend a little:** a **Hostinger KVM 2** (or an equivalent 4 to 8 GB VPS in India or Singapore) with the setup in DEPLOYMENT.md. If you are comfortable with Europe's latency and want the lowest bill, Hetzner is the cheapest. If you want to pay nothing at the start, read section 3: it is possible, with a plan B.

## 3. Starting for free: only the domain

Yes, you can launch paying **only for the domain**, and the other pieces are already free (section 1). The server is the one piece that is not free, and the free choices come with real trade-offs. Here is the honest picture.

| Free option | Can it run this shop? | Verdict |
|---|---|---|
| **Oracle Cloud "Always Free" server** | **Yes.** It is a real server, which is what the shop needs. Our containers use about 3.5 GB in total. | **The only workable free route**, but fragile (see below) |
| Render free web service | Technically, but it **goes to sleep after 15 minutes without visitors** and takes about a minute to wake. The shop's background worker (expires unpaid orders, sends emails) cannot run while asleep, and payment webhooks would hit a sleeping server | No for a shop that takes payments |
| Render free database | Expires after **30 days**, 1 GB, **no backups** | No |
| Neon free database | 1 GB, sleeps after 5 minutes of quiet, 100 compute-hours a month | Possible for a test, but you would still need somewhere to run the API |
| Google Cloud free VM (e2-micro) | Only in three **US** regions and very small. The $300 starter credit **expires after 90 days** | No |
| A PC at home with Cloudflare Tunnel (free) | Yes, for a **pilot**: you pay electricity, and the shop is down whenever the PC or your internet is | Fine for friends-and-family testing, not for a live shop |

### The free route: Oracle Always Free + Cloudflare, step by step

1. **Sign up at Oracle Cloud** and choose your **home region carefully: it cannot be changed later**. For India that means **Mumbai or Hyderabad**. Mumbai is often reported as short of free capacity, so Hyderabad (or Singapore) can be easier. A **credit card (or a debit card that works like one)** is needed for verification: RuPay, prepaid and virtual cards are commonly rejected. You are not charged for Always Free resources.
2. **Create an ARM server** (shape `VM.Standard.A1.Flex`) with **2 cores and 12 GB** and **Ubuntu 24.04**. Oracle's current allowance was reported cut to this size in 2026 (the old figure of 4 cores and 24 GB appears in many older guides). If Oracle says "out of host capacity", that is a temporary shortage: retry later, or use another region if you can.
3. **Put your domain on Cloudflare** (free plan: change the nameservers at your domain registrar).
4. **Use a Cloudflare Tunnel instead of opening web ports.** This avoids Oracle's network and firewall settings completely (Oracle blocks traffic in two places) and hides the server's address. Follow [docs/17-deploy-single-server.md](17-deploy-single-server.md) (the tunnel option) together with [DEPLOYMENT.md](../DEPLOYMENT.md) sections 3 to 7, skipping Nginx and Certbot.
5. **Photos on Cloudflare R2** (free 10 GB) and **email on Resend or Brevo** (free plans), as in section 7.
6. **Turn on the nightly backup to R2 before the first real order** (DEPLOYMENT.md section 12). This is your safety net, see the risks below.

I have **not** run this on Oracle's ARM servers: the images the shop uses (Node, PostgreSQL, Valkey) are built for ARM as well as Intel, so it should work, but treat your first deploy as the test.

### The risks of the free route, in plain words

- **Oracle can reclaim a quiet free server.** Oracle's rule: a server counts as idle if, over 7 days, its CPU use stays below 20% most of the time. A small new shop is exactly that. Reports say upgrading the account to **Pay As You Go** stops reclaiming and Oracle's documentation says it still does not charge for Always Free resources, but a forum user reported an unexpected charge after upgrading. If you upgrade, **set a budget alert** and check the billing page.
- **Free allowances change.** Oracle halved this allowance in 2026. It can change again.
- **Capacity and sign-up problems** in India (cards, regions) are common.
- **Support:** there is none for free accounts.

### Your safety net: be able to move in about an hour

Because everything is Docker plus a database dump, moving to any paid server (section 2) takes about an hour: create the new server, run the same setup, restore the newest backup from R2, change the tunnel or DNS. That is why step 6 matters. Keep a paid server in mind as the day-one plan B: a Hostinger or Hetzner server is about ₹650 to ₹1,200 a month.

### A sensible order for a ₹0 start

1. **Now (₹0):** run it locally or on Cloud Shell with the test sign-in and fake payments, add your real products and photos.
2. **Pilot (₹0):** deploy to the free Oracle server with Cashfree **sandbox** keys. Test every step with friends.
3. **Launch (domain only):** switch to Cashfree live keys. Payment fees apply only when you actually sell (section 6).
4. **When orders become steady:** move to a paid server for reliability. You do not have to rebuild anything.

## 4. What size server do you need? (measured)

For **under 1,000 users** the shop needs very little. I measured the real production build (not the development mode) on a machine limited to **2 CPU cores**, with 12 products and test data, load coming from other cores.

**Memory used** (the same pieces you will run: shop, API, database, cache):

| Piece | Idle | After heavy load |
|---|---|---|
| Shop (Next.js) | about 150 MB | about 250 to 470 MB |
| API (Fastify) | about 140 to 190 MB | about 350 MB |
| PostgreSQL | about 180 MB | about 270 MB |
| Valkey (cache), admin files | about 10 to 20 MB | about 20 MB |
| **Total** | **about 0.6 GB** | **about 1 GB** |

The server's own system and Docker add roughly another 0.5 GB.

**Speed with 50 visitors at once, on 2 cores:**

| What | Requests per second | Slowest 1% of requests |
|---|---|---|
| Shop home page | about 570 | 0.17 s |
| Shop product page | about 110 | 0.9 s |
| Shop product list | about 75 | 1.0 s |
| API: product catalogue (straight from the database) | about 480 | 0.17 s |
| API: one product | about 330 | 0.19 s |
| Any request: errors | 0 | |

**What "1,000 users" means in practice.** Say 1,000 registered customers, 300 of them visit on a busy day, looking at 8 pages each: about 2,400 page views a day. In the busiest hour that is roughly **0.1 requests a second**, against a measured capacity of **75 to 570 a second**. Even a flash sale with 200 shoppers browsing at once fits. Orders (say 50 a day) are a handful of small database writes each.

**So the minimum server is:**

| | Bare minimum | Recommended start | Comfortable |
|---|---|---|---|
| CPU | 1 to 2 cores | **2 cores** | 2 to 4 cores |
| Memory | 2 GB plus 2 GB swap | **4 GB** (Oracle's free server has 12 GB) | 8 GB |
| Disk | 30 GB | **40 to 50 GB** | 100 GB |
| System | Ubuntu 24.04 (any recent Linux with Docker works) | | |
| Location | India (Mumbai, Bangalore, Hyderabad) or Singapore | | |

Building the shop's images uses more memory than running it, which is why 2 GB servers need the swap file in the deployment guide.

**What this test does not prove:** it ran on one machine with fake data and no HTTPS or Nginx in between, it did not load-test the checkout (placing orders), and it was not run on an ARM server such as Oracle's. Real servers differ, so treat these as a good guide and run your own check before a big campaign.

**A bug the test found, now fixed:** the shop's server calls the API from one address, so under heavy use every visitor shared a single rate limit (300 requests a minute) and pages could come back without products. The API now never throttles the shop's own server, and still limits each visitor by their own address. A test covers it.

### A specific plan checked: Bluehost "NVMe 2" (1 vCPU, 2 GB, 50 GB, ₹198 a month)

You asked about this plan. **It is big enough for under 1,000 users.** I measured the shop with everything (shop, API, database, cache) sharing **one** CPU core: the shop home page handled about **435 requests a second**, a product page about **93**, the API about **417**, with no errors, and memory stayed around **0.8 to 1 GB**. The 1-core build of the shop took about 50 seconds and about 1.4 GB at its peak (warm cache; a first build can take longer), which is why it needs a swap file.

What to settle **before paying**:

1. **Location.** Bluehost's self-managed VPS page lists the **USA, London, Toronto and Amsterdam, and no India location** (a managed-VPS page mentions Mumbai, so ask). A server in Europe or the USA makes every page load and every admin click noticeably slower for Indian visitors (roughly 0.15 to 0.3 seconds extra each time). If you buy it, choose **London or Amsterdam**, the nearest, and put the domain on Cloudflare (free) so images, scripts and styles are served from India. India or Singapore is better when you can get it.
2. **Root access and Docker:** Bluehost's Docker VPS page promises full root access and a clean server. Confirm that **Ubuntu 24.04** is offered at checkout (the guide uses it).
3. **The price.** ₹198 a month on a **24-month prepaid term is ₹4,752 today**, and the price I found is **before GST** (so expect roughly ₹5,600 with 18% GST). **It renews at ₹444 a month (plus GST).** Cheaper than a 4 to 8 GB server, but a big prepayment for a shop that has no customers yet.
4. **Refund.** I only found a 30-day money-back promise on Bluehost's managed-VPS page, **not confirmed for this plan**. Ask support in writing, and **install and test the whole shop in the first week** while you can still cancel.
5. **Memory is tight.** Use the **small-server settings** (`SMALL_SERVER=1`, see DEPLOYMENT.md) and a **4 GB swap file**. Do not add other programs to the server.

Verdict: **fine for a launch under 1,000 users if the location and refund are acceptable**, and you can move to a bigger or closer server later with a backup and about an hour of work (section 3).

### What you already have, and what it is used for

- **Domain:** the shop at `yourdomain.in`, the API at `api.yourdomain.in` and the admin at `admin.yourdomain.in` (three names on one domain; Cloudflare's free plan can manage them).
- **Cashfree account:** you need the **live keys** and to add the webhook address (DEPLOYMENT.md section 9). Start with the sandbox keys.
- **Google Play Console:** it costs nothing more to host. The future Android app uses **the same API** (`api.yourdomain.in`) and the same Google sign-in client. Play asks for a privacy-policy web address and for an account-deletion option; the shop already has a privacy page and a "Delete my account" button, but check Play's current policy when you submit.

## 5. What the first year really costs (my estimate)

Rough monthly figures in rupees. Assumed exchange rates: about ₹96 to the dollar and about ₹110 to the euro. **These are estimates, not quotes.**

| Stage | Orders | Server | Domain | Photos | Email | Total per month (without payment fees) |
|---|---|---|---|---|---|---|
| **Start** | up to a few hundred a month | ₹800 to ₹1,200 (Hostinger KVM 2) or about ₹650 (Hetzner) | about ₹100 | ₹0 (R2 free tier) | ₹0 (free plans) | **about ₹900 to ₹1,400** |
| **Growing** | a few thousand a month | a 4-core, 8 to 16 GB server, ₹2,000 to ₹4,500 | about ₹100 | ₹0 to ₹150 | a paid email plan if you pass the free limits (confirm current price) | **about ₹2,500 to ₹5,000** |
| **Large** (50,000 to 100,000 customers) | many thousands | two app servers plus a managed database | about ₹100 | ₹150 to ₹500 | paid email plan | **roughly ₹10,000 to ₹25,000, widely uncertain**; plan this when you get there, with a real load test |

Capacity: the design targets about 100,000 registered customers on a modest server because most pages are cached and the database is small. That is a design estimate, **not a measured result**. Run a load test before a big campaign.

## 6. Payment fees (Cashfree)

Cashfree charges **per sale**, not per month. As of November 2026, third-party summaries and Cashfree's own pages say:

- Standard rate about **1.95%** on cards, net banking and wallets (more for American Express and international cards), plus **18% GST on the fee**.
- **UPI is listed at 0%**, but a small UPI charge for larger payments was announced and then postponed, so confirm the current rule.
- **No setup fee and no yearly fee.**
- New merchants may get a **0% platform fee up to ₹20,00,000 of sales**; the terms and dates in different sources conflict, so ask Cashfree.

Worked example (card payment, ₹500 order at 1.95% plus GST): fee ₹9.75, GST on fee ₹1.76, total ₹11.51, about **2.3%** of the sale. The same order paid by UPI at 0% costs nothing. The fee is deducted from your settlement. The shop prices already include GST for your customers.

## 7. Email, photos and the free tiers

- **Cloudflare R2 (photos):** free forever up to **10 GB** of stored photos and 1 million writes and 10 million reads a month; **no charge for downloads**. Beyond that, **$0.015 per GB a month**. A shop with a few hundred products uses well under 1 GB. You can also skip R2 and keep photos on the server (DEPLOYMENT.md, option B) at the price of backing up the disk.
- **Resend:** free plan of about **100 emails a day** (about 3,000 a month). **Brevo:** free plan of **300 emails a day**, with a "Sent with Brevo" footer on the free plan. Order emails (confirmed, shipped, delivered, cancelled) are a few per order, so small shops stay free. Confirm the plan limits on their pricing pages.
- **Cloudflare (optional):** DNS, CDN and Tunnel are free; useful but not required.
- **Let's Encrypt** certificates are free and renew themselves.

## 8. Language picker: what it costs and its one risk

The language picker uses **Google's Website Translator**, which is **free** and runs in the visitor's browser. Nothing is stored in your database. **Risk:** Google announced it no longer supports this widget from 1 October 2026. It still worked when this was built (it was tested in a real browser), but Google could switch it off. If it stops, the picker shows a message and visitors can still use their browser's own "Translate this page". The paid, supported alternative is Google Cloud Translation, which needs code changes and bills per character.

## 9. Other costs that are not hosting

Not technology, but part of running the shop: FSSAI licence and renewals, GST registration and your accountant, courier charges, packaging, and a lawyer or CA's review of the policy pages. Budget for these separately.

## 10. How to choose, in one minute

1. Buy a **domain** (a `.in` or `.com`).
2. Rent a **4 to 8 GB VPS in India or Singapore** (Hostinger KVM 2 is the simple choice).
3. Follow [DEPLOYMENT.md](../DEPLOYMENT.md): about two hours.
4. Create free accounts: Google (sign-in), Cashfree (payments), Cloudflare R2 (photos), Resend or Brevo (email).
5. Start with Cashfree **sandbox**, test an order end to end, then go live.
6. Turn on the **nightly backup** before the first real order, and copy backups off the server.

Starting cost with a paid server: a domain plus the first server term, roughly **₹1,500 to ₹3,000 up front**, then about **₹900 to ₹1,400 a month** plus payment fees. Starting cost on the free route: **the domain only** (section 3).

## Sources (checked November 2026)

- Hetzner price changes: [Hetzner price adjustment](https://docs.hetzner.com/general/infrastructure-and-availability/price-adjustment/), [Northflank summary](https://northflank.com/blog/hetzner-cloud-server-price-increases), [Bitdoze review](https://www.bitdoze.com/hetzner-cloud-review/)
- Hostinger India VPS: [Hostinger India pricing](https://www.hostinger.com/in/pricing/vps-hosting), [renewal analysis](https://hostadvice.com/hosting-company/hostinger-reviews/hostinger-india-pricing/)
- DigitalOcean: [Droplet pricing](https://www.digitalocean.com/pricing/droplets)
- Oracle free tier: [Always Free resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm), [InfoQ on the 2026 limits](https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/)
- Cashfree: [pricing docs](https://www.cashfree.com/docs/help/account/pricing), [payment gateway charges](https://www.cashfree.com/payment-gateway-charges/)
- Cloudflare R2: [R2 pricing](https://developers.cloudflare.com/r2/pricing)
- Email: [Resend pricing](https://resend.com/pricing), [Brevo free plan limits](https://help.brevo.com/hc/en-us/articles/208580669)
- Free-tier facts: [Oracle idle rules and Always Free resources](https://docs.oracle.com/iaas/Content/FreeTier/resourceref.htm), [Oracle upgrade forum thread](https://community.oracle.com/customerconnect/discussion/674112/upgrade-from-alwaysfree-to-payasyougo-to-avoid-deletion-with-an-initial-charge-of-93), [Oracle free VPS from India (card and region notes)](https://dev.to/ashish-codejourney/getting-a-free-oracle-cloud-vps-from-india-the-full-guide-and-the-rupay-wall-nobody-warns-you-4p5o), [Render free tier](https://render.com/docs/free), [Neon free plan limits](https://neon.com/docs/introduction/limits), [Google Cloud free tier](https://docs.cloud.google.com/free)
- Google Website Translator retirement: [WP Hive report](https://wphive.com/news/google-to-retire-website-translator-widget/)
