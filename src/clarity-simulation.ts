import type { Network } from "./wallet";

export type ClarityPostConditionMode = "allow" | "deny" | "originator";

export type ClaritySimulationRequest = {
  kind: "call";
  sender: string;
  network: Network;
  apiUrl: string;
  contract: string;
  functionName: string;
  functionArgs: string[];
  postConditions: string[];
  postConditionMode: ClarityPostConditionMode;
};

export type ClaritySimulationField = {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
  subMono?: boolean;
  multiline?: boolean;
};

export type ClaritySimulationResult = {
  fields: ClaritySimulationField[];
  warnings: string[];
};

export type ClaritySimulationMessage =
  | { type: "simulate"; id: string; request: ClaritySimulationRequest }
  | { type: "result"; id: string; result: ClaritySimulationResult }
  | { type: "error"; id: string; error: string };
