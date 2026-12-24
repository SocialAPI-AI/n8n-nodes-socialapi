# n8n-nodes-socialapi

[n8n](https://n8n.io) community nodes for [SocialAPI.ai](https://social-api.ai). Manage social accounts, publish posts, work the unified inbox (comments, DMs, reviews, mentions), read analytics, and start workflows on real-time events.

## Installation

Install from inside n8n:

1. Open **Settings** (gear icon, bottom-left).
2. Go to **Community Nodes**.
3. Click **Install a community node**.
4. Enter `n8n-nodes-socialapi` and click **Install**.

The **SocialAPI** action node and the **SocialAPI Trigger** node will appear in your node panel after installation.

## Authentication

1. Log in to [SocialAPI.ai](https://social-api.ai) and open **Settings > API Keys**.
2. Click **Create key**. Your key starts with `sapi_key_`. Copy it now (it is shown only once).
3. In n8n, open **Credentials** and create a new **SocialAPI API** credential.
4. Paste your key into **API Key** and leave **Base URL** at the default (`https://api.social-api.ai`).
5. Click **Save**. n8n tests the key against your account.

## Usage

1. Add a **SocialAPI** node to a workflow and select your credential.
2. Choose a **Resource**, then an **Operation**. The [reference](#resource-and-operation-reference) lists them all.
3. Fill in the required fields. The other fields are under **Additional Fields**, **More Fields** or **Filters**.

Most operations need an **Account ID**. **Account > Get Many** lists your connected accounts with their IDs.

A list operation returns one item per result. Turn on **Return All** to get every page, or set a **Limit**.

To start a workflow when something happens, such as a new comment, use the [SocialAPI Trigger](#socialapi-trigger) node.

## Resource and operation reference

### Account

| Operation | Description |
|---|---|
| Connect | Start an OAuth connection for a platform |
| Disconnect | Disconnect a connected account |
| Exchange OAuth | Exchange an authorization code for a token |
| Get Limits | Get usage limits for an account |
| Get Many | List connected accounts (optionally filtered by Brand ID) |
| List Pages | List pages associated with an account |

### Post

| Operation | Description |
|---|---|
| Create | Create a post (draft, scheduled, publish-now, or into a Queue) |
| Delete | Delete a post |
| Get | Get a single post by ID |
| Get Constraints | Fetch per-platform publishing constraints |
| Get Many | List posts with optional filters (status, platform, brand, page, date range, search) and sort order |
| Get Metrics | Refresh and return live engagement metrics for a post |
| Publish Draft | Publish a saved draft immediately |
| Retry | Retry a failed post delivery |
| Unpublish | Unpublish a published post (everywhere, or from one account only) |
| Update | Update a post's text, scheduled time or Queue |
| Validate | Validate post content against platform constraints before publishing |

### Comment

Every comment operation except List Commented Posts takes the Account ID that owns the post.

| Operation | Description |
|---|---|
| Delete | Delete a comment |
| Get Many | Get comments on a specific post |
| Get Replies | Get replies to a specific comment |
| Hide | Hide a comment |
| Like | Like a comment |
| List Commented Posts | List inbox posts that have comments (filterable by account, brand, platform, date, comment count) |
| Private Reply | Send a private DM reply to a comment author |
| Reply | Reply to a comment (at post level or as a thread reply) |
| Unhide | Unhide a previously hidden comment |
| Unlike | Unlike a comment |

### Conversation (DM)

| Operation | Description |
|---|---|
| Get | Get a single conversation by ID |
| Get Many | List conversations (filterable by account, brand, page, platform, or active/archived) |
| List Messages | List messages in a conversation |
| Mark Read | Mark a conversation as read |
| Send Message | Send a direct message in a conversation, from a given account |
| Send Typing or Seen | Show a typing indicator, or mark the person's messages as seen, without sending a message |
| Update | Archive a conversation, or move it back to active |

### Review

| Operation | Description |
|---|---|
| Get Many | List one account's reviews, newest first or by rating |
| Reply | Post a reply to a review |

Note: only listing and replying are available over the API. Update/delete reply are not supported.

### Mention

| Operation | Description |
|---|---|
| Get Many | List mentions for a specific account (optionally since a date) |
| Reply | Reply to a mention with a public comment (Instagram, Facebook, Threads, Bluesky) |

### Brand

| Operation | Description |
|---|---|
| Create | Create a brand (a logical grouping of accounts) |
| Delete | Delete a brand |
| Get Many | List all brands |
| Update | Rename a brand |

Note: there is no get-single-brand operation. Use Get Many to retrieve brand details.

### Media

| Operation | Description |
|---|---|
| Delete | Delete a media item |
| Get Many | List uploaded media items |
| Get Storage Usage | Get current storage usage for your account |
| Upload | Upload a file using the presigned flow (presign, PUT to storage, verify). Supports binary data from a previous node or a URL. No file size cap. |

### Queue

| Operation | Description |
|---|---|
| Get Many | List Queues (optionally for one Brand), to pick a Queue ID for Post > Create |

### WhatsApp

| Operation | Description |
|---|---|
| List Templates | List the message templates on a WhatsApp account (up to 100) |
| Send Template | Send an approved template message, including outside the 24-hour window |

### More operations

These operations are generated from the public API spec. Some belong to a resource above, and others have their own. Required fields are shown directly, and optional ones are under **Additional Fields**.

Some operations in the tables above also have optional fields from the spec, under **More Fields**.

<!-- generated operations: start -->

#### Account

| Operation | Description |
|---|---|
| Create Pinterest Board | Create a board on Pinterest |
| Delete Pinterest Board | Delete a board on Pinterest, along with every pin saved to it |
| Get Creator Info | Get the settings that a TikTok post needs, such as the allowed privacy levels and whether the account can post now. TikTok only. |
| Get Pinterest Account Summary | Get the public figures of a Pinterest account: followers, pins, boards and monthly views |
| Get Post Sync Status | Check whether a post sync is running for an account, and when its posts were last refreshed |
| List Pinterest Boards | List the boards of a Pinterest account |
| List Pinterest Pins | List the pins of a Pinterest account |
| Sync Posts | Refresh the posts of an account, so that new posts appear and engagement counts update. It runs in the background: check it with Get Post Sync Status. |
| Update Pinterest Board | Change the name, description or privacy of a Pinterest board |

#### Analytics

| Operation | Description |
|---|---|
| Get Account History | Get the daily history of an account: followers, platform insights, audience demographics and inbox activity |
| Get Best Times to Post | See on which weekdays and hours the posts of an account did best over the last 90 days, or less if your plan keeps less. It needs at least 10 posts. |
| Get Brand History | Get the daily history of a brand, added up over its accounts and pages |
| Get Overview | Get totals for the posts published in a period, compared with the period before, with breakdowns, top posts and best hours |
| Get Post History | Get the daily history of a published post, to see how its figures grew. For the current figures, use Post &gt; Get Metrics. |

#### Analytics Export

| Operation | Description |
|---|---|
| Create | Start an export of the analytics of an account. It runs in the background: check it with Get. |
| Get | Get the progress of an export and, once it is completed, the links to the Excel file and the report |
| Get Many | List your 50 most recent exports |
| Get Videos | Get the videos of a completed export with their metrics and, if the export includes them, transcripts and AI summaries |

#### Automation

| Operation | Description |
|---|---|
| Create | Create an Automation that answers matching comments or direct messages on an Instagram or Facebook account, without a workflow. Each action costs the same credits as when you call it from a workflow. |
| Delete | Delete an Automation and its run history. Buttons that it already sent stop working. |
| Get | Get one Automation with its number of runs, sent actions and failed actions |
| Get Many | List your Automations, newest first |
| List Runs | List the runs of an Automation in the last 30 days, newest first, with the result of each action |
| Update | Change, pause or resume an Automation. Fields that you leave out stay as they are. |

#### Conversation

| Operation | Description |
|---|---|
| Create Saved Reply | Save a reply under a title, so that you can use it again |
| Delete Saved Reply | Delete a saved reply. Messages that you already sent with its text stay as they are. |
| Download Inbox Media | Download an attachment that you received on WhatsApp or Telegram, or one that you sent with a media ID |
| Get Inbox Sync Status | Check whether an inbox sync is running, and when the last one finished |
| List Saved Replies | List your saved replies, sorted by title |
| React to Message | Add an emoji reaction to a message, or replace the one you added |
| Remove Reaction | Remove the emoji reaction of an account from a message |
| Sync Inbox | Refresh the inbox of an account from the platform. It runs in the background: check it with Get Inbox Sync Status. |
| Unsend Message | Delete a message you sent, for you and for the other person. Not every platform allows it, and some only for a limited time. |
| Update Saved Reply | Change the title or the text of a saved reply |

#### Facebook

| Operation | Description |
|---|---|
| Get Daily Page Insights | Get one row per day for a Page: followers, views, reach and post engagements |
| Get Page Insights Summary | Get the totals of a Page for the last 30 days: followers, views, reach, post engagements and net new followers |

#### Google Business Profile

| Operation | Description |
|---|---|
| Add Action Link | Add a button for bookings, reservations or orders to the profile of a location |
| Add Media | Add a photo or video to the profile of a location |
| Get Food Menus | Get the menus of a location with their sections, dishes and prices |
| Get Media Item | Get one photo or video from the profile of a location |
| Get Performance Metrics | Get daily figures for a location, such as views on Google Search and Maps, calls, requests for directions and website clicks |
| Invite Manager | Invite a person by email to manage the profile. The account must be connected with the Google login of an owner. |
| List Action Link Types | List the kinds of action link that Google accepts for a location |
| List Action Links | List the booking, reservation and ordering links shown as buttons on the profile of a location |
| List Attributes | List the attributes set on a location, such as outdoor seating or accepted payment methods |
| List Available Attributes | List every attribute that a location can have, with its type and accepted values |
| List Managers | List everyone with access to the profile: owners, managers and pending invitations |
| List Media | List the photos and videos on the profile of a location |
| List Search Keywords | List what people searched for before they saw the location, by month. For a rare keyword, Google gives an upper limit instead of the count. |
| Remove Action Link | Delete an action link. Links that another provider added cannot be deleted. |
| Remove Manager | Remove the access of a person, or withdraw their invitation. Owners cannot be removed. |
| Remove Media | Delete a photo or video that you added. Photos from customers cannot be deleted. |
| Replace Food Menus | Replace every menu of a location, so send the full list each time |
| Update Action Link | Change an action link. Links that another provider added cannot be changed. |
| Update Attributes | Set attributes of a location. The ones that you do not list stay as they are. |
| Update Location | Change the public profile of a location. A field that you leave out stays as it is, and one that you send empty is cleared. |

#### Instagram

| Operation | Description |
|---|---|
| Accept Collaboration Invite | Accept an invite to a shared post, which then appears in the feed of this account. Invites expire after 14 days. |
| Decline Collaboration Invite | Decline an invite to a shared post, which then stays out of the feed of this account |
| Get Account Summary | Get the profile counts of an account and its totals for the last 30 days: reach, views, interactions, engaged accounts and net new followers |
| Get Participant Profile | Get the Instagram profile of a person in a conversation, and whether you follow each other |
| List Collaborators | List who was invited to a shared post, and whether they accepted |
| List Stories | List the stories of an account that are live now |

#### LinkedIn

| Operation | Description |
|---|---|
| Get Insights | Get the follower count of a LinkedIn account and the performance of its recent posts |

#### Post

| Operation | Description |
|---|---|
| Get Metrics for Several Posts | Get the engagement metrics of up to 20 published posts at once |
| Import From CSV | Create several posts from a CSV file |

#### Queue

| Operation | Description |
|---|---|
| Create | Create a weekly list of posting times for a Brand. A Brand can have up to 20 Queues. |
| Delete | Delete a Queue. Its posts keep their scheduled times. |
| Get | Get one Queue with its posting times |
| Preview Next Times | List the next free times of a Queue, soonest first |
| Update | Change, pause or resume a Queue. Fields that you leave out stay as they are. |

#### Review

| Operation | Description |
|---|---|
| List Accounts with Reviews | List the accounts that can have reviews, each with its average rating and number of reviews |

#### Threads

| Operation | Description |
|---|---|
| Get Insights | Get the engagement metrics of one Threads post or of the whole account |
| Get Public Profile (Beta) | Get a public Threads profile and its metrics by exact username. This is in beta, and Threads may refuse the request until Meta approves the permission it needs. |

#### TikTok

| Operation | Description |
|---|---|
| Get Account Summary | Get the profile of a TikTok account with its followers, likes and number of videos |
| List Popular Sounds | List up to 100 popular sounds that a post of this account can use. The account must be connected through TikTok Business. |
| List Sound Genres | List the genres that List Popular Sounds can filter by |
| Sync Videos | Refresh the videos of an account. It runs in the background: check it with Account &gt; Get Post Sync Status. |

#### WhatsApp

| Operation | Description |
|---|---|
| Create Template | Submit a new message template. Meta reviews it before you can send it. |
| Delete Template | Delete a template in all its languages. A template that an active campaign uses cannot be deleted. |
| Deregister Phone Number | Release the phone number, so that you can use it with another provider. The account stays connected to SocialAPI. |
| Get Business Profile | Get the public business profile that customers see in the chat |
| Get Phone Number Status | Check whether a phone number is verified and registered with WhatsApp Business |
| Get Template | Get one message template by its WhatsApp ID |
| Register Phone Number | Register a verified phone number and set its 6-digit PIN. Keep the PIN: if you lose it, you wait 7 days before you can reset it. |
| Request Verification Code | Ask WhatsApp to send a verification code to the phone number by SMS or voice call |
| Update Business Profile | Change the public business profile. Fields that you leave out stay as they are. |
| Update Template | Replace the components of a template. It must be approved, rejected or paused, and Meta reviews it again. |
| Validate Template | Check a message template against the rules of WhatsApp, without submitting it |
| Verify Phone Number | Confirm the phone number with the 6-digit code that WhatsApp sent to it |

#### YouTube

| Operation | Description |
|---|---|
| Get Channel Summary | Get the title of a YouTube channel with its subscribers, videos and views |
| Moderate Comment | Publish, hold or reject a comment on your YouTube channel |
| Sync Videos | Refresh the videos of an account. It runs in the background: check it with Account &gt; Get Post Sync Status. |
| Update Comment | Change the text of a comment that this account wrote |
| Update Video | Change the title, description, visibility, tags or thumbnail of a published video |

<!-- generated operations: end -->

## SocialAPI Trigger

The **SocialAPI Trigger** node starts a workflow when a SocialAPI event fires (e.g. `comment.received`, `dm.received`, `review.received`, `post.published`).

**Important: the trigger requires a publicly reachable n8n instance.** SocialAPI must be able to deliver HTTP POST requests to your n8n webhook URL. Use n8n Cloud, or a self-hosted instance with a public domain and HTTPS. The trigger will not work from a local `localhost` instance unless you expose it via a tunnel (e.g. ngrok).

When a workflow using the trigger node is activated, it registers a webhook with SocialAPI automatically. When you deactivate the workflow, the webhook is removed.

The trigger checks the signature and the send time of each event. It refuses an event whose send time is more than 5 minutes from your server's clock, so keep the clock of a self-hosted n8n server in sync.

SocialAPI returns the signing secret once, when the trigger registers its webhook. A trigger without a stored secret answers `401` and starts no workflow. To register a new webhook with a new secret, deactivate the workflow and activate it again.

## Example workflows

### 1. Publish a scheduled post to Instagram and LinkedIn

This workflow creates a post scheduled for a future date, targeting multiple connected accounts.

1. Add a **Manual Trigger** (or any trigger that provides post content).
2. Add a **SocialAPI** node. Set **Resource** to `Post` and **Operation** to `Create`.
3. Fill in **Text** with the post body.
4. Under **Targets**, add one entry per account: set **Account ID** to your Instagram account ID and another entry for your LinkedIn account ID.
5. Under **Additional Fields**, set **Schedule At** to the desired publish time (ISO 8601 or a datetime expression).
6. Execute the workflow. The post is created as `scheduled` and will publish at the specified time.

To publish immediately instead of scheduling, set **Publish Now** to `true` under Additional Fields and omit the Schedule At date.

### 2. Reply to new Instagram comments

This workflow answers each new comment on the posts of an Instagram account.

1. Add a **SocialAPI Trigger** node. Select `comment.received` in the **Events** field.
2. Set **Account ID Filter** to the ID of your Instagram account.
3. Add an **IF** node that checks that `{{ $json.data.author.name }}` is not equal to your own username. This keeps the workflow from answering its own replies.
4. On the `true` branch, add a **SocialAPI** node. Set **Resource** to `Comment` and **Operation** to `Reply`.
5. Set these fields:
   - **Account ID**: `{{ $json.data.account_id }}`
   - **Inbox Post ID**: `{{ $json.data.platform_post_id }}`
   - **Reply To Comment ID**: `{{ $json.data.id }}`
   - **Text**: your reply
6. Activate the workflow.

Note: activating the workflow registers the webhook with SocialAPI. Your n8n instance must be publicly reachable for delivery to succeed.

### 3. Upload a large video then publish it as a post

This workflow uploads a video file (any size) to SocialAPI storage and then creates a post that includes the video.

1. Add an **HTTP Request** node with the response format **File**, or a **Read/Write Files from Disk** node, to load your video file.
2. Add a **SocialAPI** node. Set **Resource** to `Media` and **Operation** to `Upload`.
   - Set **Source** to `Binary File` and **Input Binary Field** to `data` (or the binary property name from step 1).
   - The node runs the three-step presigned upload: it fetches a presigned URL, PUTs the file directly to storage, and then verifies the upload. The returned item includes a `media_id`.
3. Add a second **SocialAPI** node. Set **Resource** to `Post` and **Operation** to `Create`.
4. Set **Text** to the post caption.
5. Under **Targets**, add the account(s) to publish to.
6. Under **Additional Fields**, set **Media IDs** to `{{ $json.media_id }}` (the ID returned by the Upload step).
7. Set **Publish Now** to `true` to publish immediately, or set **Schedule At** to schedule it.
8. Execute the workflow. The video is uploaded and the post is created with it attached.

### 4. Send a weekly report of your posts

This workflow compares the last 7 days with the 7 days before.

1. Add a **Schedule Trigger** node that runs every Monday.
2. Add a **SocialAPI** node. Set **Resource** to `Analytics` and **Operation** to `Get Overview`.
3. Under **Additional Fields**, set **From** to `{{ $today.minus({ days: 7 }).toISODate() }}` and **To** to `{{ $today.minus({ days: 1 }).toISODate() }}`.
4. Add a node that sends a message, such as **Slack** or **Gmail**, with this text:

   ```text
   {{ $json.totals.posts }} posts, {{ $json.totals.engagements }} engagements (the week before: {{ $json.previous.engagements }})
   ```

## How the node follows the API

The operations under [More operations](#more-operations) and the fields under **More Fields** are generated from the public SocialAPI spec. To update them:

1. Replace `openapi.json` with the [current spec](https://raw.githubusercontent.com/SocialAPI-AI/socialapi-cli/main/openapi.json).
2. Run `npm run generate`. It writes `nodes/SocialApi/generated` and the tables in this README. If a hand-written operation no longer matches the API, it stops and names the operation.
3. Run `npm run build`, `npm run lint`, `npm test` and `npm run scan`. The last one is n8n's own check of community packages.

`integration-triage.json` lists the API operations that the node leaves out, and why. `generator.overrides.json` sets the resource of each API area (a tag in the spec) and holds the labels and descriptions written by hand. The generator reports an area that is in neither file as `new-area=` and leaves it out.

## Version history

### 0.3.0

- New resources: Analytics, Analytics Export, Automation, Facebook, Google Business Profile, Instagram, LinkedIn, Threads, TikTok and YouTube.
- More operations for Account, Conversation, Post, Queue, Review and WhatsApp, and more optional fields under **More Fields**. See [More operations](#more-operations).
- The trigger checks the current SocialAPI signature, which covers the time the event was sent. It accepts the older signature only when the request does not carry the current one.
- Active workflows keep running after the update. The exception is a trigger without a stored signing secret: it answers `401` and starts no workflow until you activate the workflow again or restart n8n, which registers a new webhook.
- The SocialAPI node encodes IDs before it puts them in a request path. Enter each ID exactly as SocialAPI returns it. If your workflow encodes IDs itself, remove that step.
- If an ID is missing, or is only `.` or `..`, the node stops with an error that says so and does not send the request.

## License

MIT. See [LICENSE](LICENSE).
