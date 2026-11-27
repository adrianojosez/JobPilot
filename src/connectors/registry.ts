import type { SourcesConfig } from '../core/config';
import type { Connector } from './connector';
import { GreenhouseConnector } from './greenhouse';
import { LeverConnector } from './lever';
import { RemotiveConnector } from './remotive';

export function buildConnectors(sources: SourcesConfig): Connector[] {
  const list: Connector[] = [];
  if (sources.greenhouse.boards.length) list.push(new GreenhouseConnector(sources.greenhouse.boards));
  if (sources.lever.companies.length) list.push(new LeverConnector(sources.lever.companies));
  if (sources.remotive.categories.length || sources.remotive.searches.length) {
    list.push(new RemotiveConnector(sources.remotive.categories, sources.remotive.searches));
  }
  return list;
}
