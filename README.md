# Mushroom Manager

Inventory, sales, usage and profit sharing for a two-partner mushroom business. Runs in any browser and can be added to an iPhone Home Screen.

## Setup (one time)

1. In Supabase, open **SQL Editor**, paste all of `setup.sql`, and press **Run**.
2. Put the project's URL and publishable (anon) key in `config.js`.
3. In this repository, open **Settings > Pages**, choose branch **main** and folder **/ (root)**, and save.

The first two accounts that sign in become the partners. Nobody else can see or change the books.

## How the numbers work

- Grams are stored as milligrams and money as cents, so totals are exact.
- Sales and usage draw from the oldest batch first. Gross profit is sales revenue minus the cost of the mushrooms sold and used.
- The database refuses any entry, edit or reversal that would push inventory below zero, even if both phones save at once.
- Entries can be edited or reversed but never deleted; each edit keeps what it changed.

`vendor/supabase.js` is the Supabase JavaScript client (MIT license, see `vendor/SUPABASE-LICENSE`).
