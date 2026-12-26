# ওষুধসাথী · Medicine Reminder for Parents

A large-text, Bangla-first daily checklist for medicine schedules entered by the user. The Vue app stores schedules, check marks and the most recent refill for each medicine in this browser's local storage.

## Use

- Select **নতুন ওষুধ** and enter the name, daily times, start date and any instructions you already have. End and next refill dates are optional. The app uses the device's local date and time.
- Use **দৈনিক তালিকা** to check off a time and the arrows to review another day. Today's unchecked entries show when their scheduled time has arrived.
- Enter a next refill date when adding or editing a medicine. **রিফিল করেছি** records the date and clears the pending refill. Set the next date from **ওষুধের তালিকা**.
- Optionally enter how many pills are left and how many are taken each time. Checking a dose subtracts and unchecking restores the same amount. Doses checked before the count, or dated before that day, do not change it. The app shows an estimate from check marks, a low-stock notice at five days or less, and **রিফিল যোগ করুন** to add pills. Counts are included in the private backup and left out of shared schedules.
- In **শেয়ার ও সেটিংস**, enable browser notifications if supported. Enabling them sends a generic test notification. In-app and browser reminders depend on the app running. A closed or suspended app cannot deliver them, and browser or OS settings may delay or suppress them. [Notifications documentation](https://developer.mozilla.org/en-US/docs/Web/API/Notifications_API/Using_the_Notifications_API).
- **ক্যালেন্ডার ফাইল** creates an .ics file with future local wall-clock events, daily recurrence, and an alarm at the scheduled time. Import it into a calendar on the phone and verify the event time, recurrence and alarm. Calendar apps may ignore imported alarms. The optional details checkbox exports medicine names and instructions. Even generic events include schedule times. The selected calendar may sync the file contents or share them with other people. Review old calendar events when updating a schedule.
- **সময়সূচি রপ্তানি** prepares a JSON file with medicine names, written instructions, dates and times. Share it deliberately. The recipient can preview and add schedules with **সময়সূচি আমদানি**. Imports skip existing schedules and preserve local check-offs. The JSON contains no check-offs or completed refill history. Changes on each device are independent.

## Run and deploy

Use Node.js 22.12 or newer. Run these from this directory.

```sh
npm ci
npm test
npm run dev
npm run build
npm run preview
```

For a local Cloudflare check, run `npx wrangler dev` after building. For a production release, sign in with `npx wrangler login`, choose an available Worker name in `wrangler.jsonc`, then run `npm run deploy`. Wrangler serves only the built `dist` assets. Use the assigned HTTPS URL for browser notification permissions. [Cloudflare Workers Static Assets](https://developers.cloudflare.com/workers/static-assets/).

## Licence

The code is open source under the [MIT licence](LICENSE).
