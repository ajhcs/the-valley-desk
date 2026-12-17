import shippedProjects from "../content/public-directory-projects.json";
import { createDirectoryCatalog, type DirectoryProject } from "./public-directory-data";

/** The project list shipped with this build, for when the database cannot be read. Reading it costs
 *  more CPU time than a whole page, so import this module only where that list is really needed. */
export const shippedCatalog = createDirectoryCatalog(shippedProjects as DirectoryProject[]);
