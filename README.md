# Budget Weekly Planner

An Android-priority Expo mobile app for beginner-friendly weekly budgeting. Track weekly income, planned bills, everyday expenses, and the money remaining for the week.

## Run

```bash
npm install
npm run android
```

Copy `.env.example` to `.env` and add your Supabase project values.

## Supabase

Run `supabase/schema.sql` in your Supabase SQL editor. The app stores one local user profile per device and syncs weekly budget records when Supabase environment variables are configured.
