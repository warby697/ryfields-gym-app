# Ryfields Gym: December ads

The goal: fill the last 52 places. At 200 members we are full and joining locks (the ads and pages never mention 200). The offer (December only): **£5 to start, nothing more until 5 January.**

## What changes from last time

- **Two routes, run side by side.** Most of the budget goes to ads that send people straight to the join page, where they can pay £5 in one go. A smaller share runs a lead form for people who want a chat first.
- **The ad does the selling.** Price, offer and the countdown go in the ad, so whoever clicks already knows the deal.
- **Replies within a minute.** A lead now gets an email the moment the form comes in, with the join page link. Paul gets an alert at the same time to ring them.
- **Meta learns who actually joins.** Once the two settings below are added, the system tells Meta who booked a look round and who paid. Meta then finds more people like them, not just more form fillers.

## Route 1: straight to join (about 70% of budget)

- **Objective:** Sales (or Leads, if Sales will not let you pick the website event yet).
- **Link:** https://app.ryfieldsgym.com/join/
- **Button:** Sign up
- **Area:** 3 to 5 miles around the gym. Ages 18 to 55.
- **Placements:** Facebook and Instagram feeds, Stories and Reels.

## Route 2: lead form (about 30% of budget)

- **Objective:** Leads, instant form, form type **Higher intent** (adds a review screen, so fewer junk leads).
- **Questions** (keep the wording, the system reads the answers):
  1. **How soon do you want to start?** Right now / New Year / Just looking
  2. **Where do you live?** Orford or Ryfields (WA2) / Elsewhere in Warrington / Outside Warrington
- **Contact fields:** first name, email, phone (prefilled by Meta).
- **Thank-you screen:** "Thanks! Check your email in the next minute: everything is on one page." Button: **View the gym**, link https://app.ryfieldsgym.com/join/

## Ad copy

Use 2 or 3 of these at once and let Meta pick the winner.

**A. The countdown**
> Only 52 places left before Ryfields is full. Once we are full, joining closes.
> £5 gets you in today. Nothing more until 5 January.
> Gym from £25 a month. No contract. Open 6am to 8pm every day.
> Headline: £5 today, then nothing until January

**B. Start before Christmas**
> Why wait for New Year to start?
> Train all of December for £5. Your membership starts properly on 5 January.
> Friendly local gym in Orford, Warrington. Classes with Becky included on Gym Plus.
> Headline: All of December for £5

**C. Come and see it**
> Not sure a gym is for you? Come and have a look round first.
> Tuesdays and Saturdays at 10am, booking only. No pressure, no sales pitch.
> Or join on the spot for £5, nothing more until January.
> Headline: Book a look round at Ryfields

## Pictures and video

- Real photos of the gym work better than stock. A 10 to 15 second phone video walking through the door and round the floor is the strongest.
- Put "£5 to start" in big text on the image.
- Update the "52 places left" number in the ad each week to match the page.

## Two settings to add before launch

In Meta Events Manager, create a dataset (Pixel) and a Conversions API token. Then add both to Netlify as:
- `META_DATASET_ID`
- `META_CAPI_TOKEN`

Without these, everything still works; Meta just does not learn who joined.

## What to watch each week

| Number | Where | Good sign |
| --- | --- | --- |
| Cost per join | Meta vs new members | Under £30 |
| Leads who join within 7 days | Leads page | 1 in 5 or better |
| Look rounds booked and turned up | Alerts and Leads page | Most turn up |
| Places left | Join page | Going down every week |

If one ad costs twice as much per join as the others after a week, switch it off.
