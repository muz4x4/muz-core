# Glossary

One word for one idea, in screens, code and tests.

| Word | Meaning |
| --- | --- |
| **core** | Everything in `src/core/`. Copied into each app and never edited there. |
| **core version** | The Muz Core version an app's copy came from, in its `core.lock.json`. |
| **kind** | One sort of saved data, such as items. Each has its own check, format changes and samples. |
| **record** | One saved thing of a kind, such as one item. |
| **copy** | Everything one device tells the others, in one file in Drive that only it writes. |
| **join** | Making one set of data from two devices' copies. |
| **joining rule** | What happens to a field that two devices changed: `ask`, `later` or `each`. |
| **part** | What is joined as one: a field, or one name in a list. |
| **question** | Two values that both devices changed, kept until the user picks one. |
| **format** | The shape of a kind's records. Its number is the format changes so far, plus one. |
| **format change** | One step that turns records of one format into the next. On screen, part of an update. |
| **sample** | Made-up records in an older format, which a test brings up to date. |
| **rollback copy** | Everything saved, copied on the device just before a format change. It isn't a backup. |
| **put back** | Replacing the data with the rollback copy after a change failed or was cut off. |
| **view-only** | The data can be seen and backed up but not edited, because its format change failed. |
| **backup** | One file the user keeps somewhere else. |
| **backup light** | The sign in the top bar: green, yellow or red. |
| **passphrase** | The words that lock and open backups. Never "password". |
| **restore** | Replacing everything with a backup or the rollback copy. |
| **draft** | What is typed into one record and not saved yet. It is kept on the device, but isn't a change. |
| **hold** | A reason not to switch to a new version yet, such as something being typed. |
| **quiet moment** | Ten seconds without a touch, or the app being opened or coming back. |
| **demo** | Made-up data, kept apart from the user's own. |
| **test version** | A build made only to try updating, numbered such as `0.2.0-t7`. |
| **test record** | A small record beside the items, which test versions change. |
| **extras** | What a test version adds to the app. An ordinary app has none. |
| **shared folder** | `MUZ-APPS` in the user's Google Drive, with a folder inside it for each app. |
| **pass** | What Google gives the app after a sign-in. It lasts about an hour. |
| **renew** | Getting a new pass by going to Google and straight back, with no question. |
| **attached file** | A file that a record refers to, such as a PDF. Its contents are kept apart from the records. |
| **piece** | 4 MB of an attached file, as it is on the device and in a backup. |
| **part** | What goes to Google in one request when a file is too big for one. |
| **locked**, **open** | Whether attached files in Google Drive can be opened only by the app, or by anyone who can see that Drive. |
| **waiting** | Said of a backup whose attached files aren't all in Drive yet. |
| **showing** | Letting other people see the user's data, view only. |
| **looking** | Seeing what another person shows. |
| **shown copy** | The one file in the owner's Drive that the others read. |
| **pretend Google** | The stand-in for Google Drive that the tests use. No proof of the real one. |
