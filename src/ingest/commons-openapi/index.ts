import * as core from "./core";
import * as geography from "./geography";
import * as hospitals from "./hospitals";
import * as programs from "./programs";
import * as records from "./records";
import * as coverage from "./coverage";
import * as prices from "./prices";
import * as codes from "./codes";

export const commonsPaths = {
  ...core.paths,
  ...geography.paths,
  ...hospitals.paths,
  ...programs.paths,
  ...records.paths,
  ...coverage.paths,
  ...prices.paths,
  ...codes.paths,
};

export const commonsSchemas = {
  ...core.schemas,
  ...geography.schemas,
  ...hospitals.schemas,
  ...programs.schemas,
  ...records.schemas,
  ...coverage.schemas,
  ...prices.schemas,
  ...codes.schemas,
};
