// The stores backup tasks copy their snapshots to (backupStores.js), by
// name: as a row's label (`title`), inside a sentence (`the`) and at a
// sentence's start (`The`), keyed as the server keys them. Apart from the
// rest of what the Backups pane knows of a store because the tasks tray
// names a job's store at startup (tasks/taskKinds.js: "Restore “Lab” from
// Google Drive"), and backupStores.js is the lazy Settings chunk's.
import { t } from "../shared/i18n/i18n.js";

export const STORE_NAMES = {
  drive: { title: () => t("Google Drive"), the: () => t("Google Drive"), The: () => t("Google Drive") },
  onedrive: { title: () => t("OneDrive"), the: () => t("OneDrive"), The: () => t("OneDrive") },
  bucket: { title: () => t("Bucket"), the: () => t("the bucket"), The: () => t("The bucket") },
};

// Whether `key` names a store this build knows.
export const isStore = (key) => Object.hasOwn(STORE_NAMES, key);

// A store's name inside a sentence and at a sentence's start; the key
// itself for one this build does not know (a job from a newer server).
export const the = (store) => STORE_NAMES[store]?.the() ?? store;
export const The = (store) => STORE_NAMES[store]?.The() ?? store;
