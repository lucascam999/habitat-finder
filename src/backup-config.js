// Which online database the walk backup uses (Firebase, Sydney region).
// These two values only name the project, they are not passwords: Firebase web
// keys are meant to ship in the app (firebase.google.com/docs/projects/api-keys).
// What protects the walks is the sign-in plus scripts/backup/firestore.rules.
// Never put a password, a reader key or a service account file in this repo.
// While projectId is empty the backup does not appear in the app.
export const BACKUP = { projectId: 'habitat-finder-24ed5', apiKey: 'AIzaSyCeh_kUmyBQKLTvpOnIf7XLkGJx2eE2HSA' };
