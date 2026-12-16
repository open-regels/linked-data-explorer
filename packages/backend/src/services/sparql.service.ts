// packages/backend/src/services/sparql.service.ts
// UPDATED: Added endpoint parameter support with per-endpoint caching

import axios, { AxiosInstance } from 'axios';
import { config } from '../utils/config';
import { assetsListUrl } from '../utils/triplydbAssets';
import logger from '../utils/logger';
import { createOutboundClient } from '../utils/outboundHttp';
import {
  DmnModel,
  DmnVariable,
  ChainLink,
  EnhancedChainLink,
  SemanticEquivalence,
  ChainCycle,
  ServiceLink,
} from '../types/dmn.types';
import { getErrorMessage, getErrorDetails } from '../utils/errors';

/** One dct:requires pair: `service` relies on `required`. */
export interface ServiceRequirement {
  service: string;
  serviceTitle?: string;
  required: string;
  requiredTitle?: string;
}

/**
 * Type for SPARQL query result bindings
 */
interface SparqlBinding {
  value: string;
  type?: string;
  datatype?: string;
  'xml:lang'?: string;
}

/**
 * Type for a single SPARQL result row
 */
type SparqlResultRow = Record<string, SparqlBinding>;

/**
 * Type for complete SPARQL query results
 */
interface SparqlQueryResult {
  results?: {
    bindings?: SparqlResultRow[];
  };
}

/**
 * Cache entry for DMN list
 */
interface CacheEntry {
  data: DmnModel[];
  timestamp: number;
}

/**
 * Service for querying TriplyDB via SPARQL
 * Provides methods to discover DMN models and their relationships
 *
 * UPDATED: Now supports multiple endpoints with separate caches per endpoint
 */
export class SparqlService {
  private client: AxiosInstance;

  // NEW: Cache per endpoint (Map of endpoint URL -> cache entry)
  private dmnCacheMap: Map<string, CacheEntry> = new Map();

  private readonly CACHE_TTL = 5 * 60 * 1000; // 5 minutes

  constructor() {
    // Default client (for backward compatibility)
    this.client = axios.create({
      baseURL: config.triplydb.endpoint,
      timeout: config.triplydb.timeout,
      headers: {
        Accept: 'application/sparql-results+json',
      },
    });

    logger.info('SPARQL Service initialized', {
      endpoint: config.triplydb.endpoint,
      timeout: config.triplydb.timeout,
    });
  }

  /**
   * Execute a SPARQL query against TriplyDB
   * NEW: Accepts optional endpoint parameter
   *
   * @param query - SPARQL query string
   * @param endpoint - Optional SPARQL endpoint URL (defaults to config endpoint)
   * @param timeoutMs - Optional per-request timeout, shorter than the client's
   * @returns Query results
   * @throws Error if query fails
   */
  private async executeQuery(
    query: string,
    endpoint?: string,
    timeoutMs?: number
  ): Promise<SparqlQueryResult> {
    try {
      const targetEndpoint = endpoint || config.triplydb.endpoint;

      logger.debug('Executing SPARQL query', {
        endpoint: targetEndpoint,
        queryLength: query.length,
      });

      // A new Axios instance is created on every call when a custom endpoint is provided.
      // This is intentional: custom endpoints are ad-hoc and their host/base path differ
      // from the default client, so they cannot share the same Axios instance. That
      // endpoint is also caller-chosen, so this per-call client is the guarded one (#142).
      // The default client (this.client) is reused for performance on the standard endpoint.
      const client = endpoint
        ? createOutboundClient({
            baseURL: endpoint,
            timeout: config.triplydb.timeout,
            headers: { Accept: 'application/sparql-results+json' },
          })
        : this.client;

      const response = await client.post('', query, {
        headers: { 'Content-Type': 'application/sparql-query' },
        ...(timeoutMs && { timeout: timeoutMs }),
      });

      return response.data as SparqlQueryResult;
    } catch (error: unknown) {
      logger.error('SPARQL query failed', getErrorDetails(error));
      throw new Error(`SPARQL query failed: ${getErrorMessage(error)}`);
    }
  }

  /**
   * Get all DMN models from TriplyDB
   * Uses 5-minute cache to avoid repeated queries (separate cache per endpoint)
   * NEW: Accepts optional endpoint parameter
   * NEW: Accepts optional refresh parameter to bypass cache
   *
   * @param endpoint - Optional SPARQL endpoint URL (defaults to config endpoint)
   * @param refresh - If true, bypass cache and fetch fresh data
   * @returns Array of DMN models with inputs and outputs
   */
  async getAllDmns(endpoint?: string, refresh = false): Promise<DmnModel[]> {
    const now = Date.now();
    const targetEndpoint = endpoint || config.triplydb.endpoint;

    // If refresh requested, skip cache check
    if (refresh) {
      logger.info('Refresh requested, bypassing cache', { endpoint: targetEndpoint });
      // Continue to fetch fresh data...
    } else {
      // Check cache for this specific endpoint
      const cached = this.dmnCacheMap.get(targetEndpoint);
      if (cached && now - cached.timestamp < this.CACHE_TTL) {
        const age = Math.round((now - cached.timestamp) / 1000);
        logger.info('Using cached DMN list', {
          endpoint: targetEndpoint,
          count: cached.data.length,
          age: age + 's',
        });
        return cached.data;
      }
    }

    // Fetch fresh data
    logger.info('Fetching fresh DMN list from TriplyDB', {
      endpoint: targetEndpoint,
      reason: refresh
        ? 'refresh requested'
        : this.dmnCacheMap.get(targetEndpoint)
          ? 'cache expired'
          : 'cache empty',
    });

    const query = `
PREFIX cprmv: <https://cprmv.open-regels.nl/0.3.0/>
PREFIX cprmv041: <https://standaarden.open-regels.nl/standards/cprmv/0.4.1#>
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX ronl: <https://regels.overheid.nl/termen/>
PREFIX ronl-gov: <https://regels.overheid.nl/ontology#>
PREFIX cv: <http://data.europa.eu/m8g/>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT ?dmn ?identifier ?title ?description ?deploymentId ?deployedAt
       ?implementedBy ?lastTested ?testStatus
       ?service ?serviceTitle ?organization ?orgName ?logo
       ?validationStatus ?validatedBy ?validatedByName ?validatedAt ?validationNote
WHERE {
  # DecisionModel type: support CPRMV 0.3.0 and CPRMV 0.4.1 namespaces
  { ?dmn a cprmv:DecisionModel } UNION { ?dmn a cprmv041:DecisionModel }
  ?dmn dct:identifier ?identifier ;
       dct:title ?title .

  OPTIONAL { ?dmn dct:description ?description }
  OPTIONAL { ?dmn cprmv:deploymentId ?deploymentId }
  OPTIONAL { ?dmn cprmv041:deploymentId ?deploymentId }
  OPTIONAL { ?dmn cprmv:deployedAt ?deployedAt }
  OPTIONAL { ?dmn cprmv041:deployedAt ?deployedAt }

  # implementedBy: support old (ronl:), CPRMV 0.3.0 (cprmv:) and CPRMV 0.4.1 (cprmv041:)
  OPTIONAL { ?dmn ronl:implementedBy ?implementedBy }
  OPTIONAL { ?dmn cprmv:implementedBy ?implementedBy }
  OPTIONAL { ?dmn cprmv041:implementedBy ?implementedBy }

  OPTIONAL { ?dmn cprmv:lastTested ?lastTested }
  OPTIONAL { ?dmn cprmv041:lastTested ?lastTested }
  OPTIONAL { ?dmn cprmv:testStatus ?testStatus }
  OPTIONAL { ?dmn cprmv041:testStatus ?testStatus }

  # Traverse DMN → Service → Organization → Logo
  # Support old (ronl:implements), CPRMV 0.3.0 (cprmv:implements) and CPRMV 0.4.1 (cprmv041:implements)
  OPTIONAL {
    {
      # CPRMV 0.4.1 namespace (canonical going forward)
      ?dmn cprmv041:implements ?service .
    } UNION {
      # CPRMV 0.3.0 namespace (facts endpoint uses this)
      ?dmn cprmv:implements ?service .
    } UNION {
      # OLD namespace (RONL/DMN-discovery endpoints use this)
      ?dmn ronl:implements ?service .
    }

    ?service dct:title ?serviceTitle .
    
    OPTIONAL {
      ?service cv:hasCompetentAuthority ?organization .
      ?organization skos:prefLabel ?orgName .
      
      OPTIONAL {
        ?organization foaf:logo ?logo
      }
    }
  }
  
  # NEW: Validation metadata (RONL Ontology v1.0)
  # Only in new governance namespace (no backward compatibility needed - these are new properties)
  OPTIONAL { ?dmn ronl-gov:validationStatus ?validationStatus }
  OPTIONAL { 
    ?dmn ronl-gov:validatedBy ?validatedBy .
    # Get organization name for validated by
    OPTIONAL {
      ?validatedBy skos:prefLabel ?validatedByName .
    }
  }
  OPTIONAL { ?dmn ronl-gov:validatedAt ?validatedAt }
  OPTIONAL { ?dmn ronl-gov:validationNote ?validationNote }
}
ORDER BY ?identifier
`;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    // Fetch vendor counts in a single aggregated query up front so we avoid
    // issuing one extra SPARQL request per DMN when building the final list.
    // Same pattern for dct:requires between services: one query for the whole
    // endpoint, attached per DMN below (sgort/ttl-editor#223). The two run side
    // by side (#319); both degrade to empty rather than throwing.
    const [vendorCounts, requirements] = await Promise.all([
      this.getVendorCounts(targetEndpoint),
      this.getServiceRequirements(targetEndpoint),
    ]);

    logger.info(`Found ${bindings.length} DMN records`);

    // The main SPARQL query returns one row per (DMN, service, organisation) combination,
    // which means a single DMN appears multiple times when it is linked to several services
    // or organisations. We group by DMN URI and keep only the first occurrence's scalar
    // fields (identifier, title, etc.) while discarding the repeated service/org columns.
    const dmnMap = new Map<string, DmnModel>();

    for (const binding of bindings) {
      const id = binding.dmn.value;
      if (!dmnMap.has(id)) {
        // Resolve the logo filename stored in the RDF graph to a versioned TriplyDB asset URL.
        // This is done once per unique DMN (inside the deduplication check) to avoid
        // redundant network calls for repeated rows of the same DMN.
        let logoUrl: string | undefined;
        if (binding.logo?.value && binding.organization?.value) {
          logoUrl = await this.resolveLogoUrl(
            binding.logo.value,
            binding.organization.value,
            endpoint
          );
        }

        dmnMap.set(id, {
          id,
          identifier: binding.identifier.value,
          title: binding.title.value,
          description: binding.description?.value,
          deploymentId: binding.deploymentId?.value,
          deployedAt: binding.deployedAt?.value,
          implementedBy: binding.implementedBy?.value,
          lastTested: binding.lastTested?.value,
          testStatus: binding.testStatus?.value as 'passed' | 'failed' | 'pending' | undefined,
          service: binding.service?.value,
          serviceTitle: binding.serviceTitle?.value,
          organization: binding.organization?.value,
          organizationName: binding.orgName?.value,
          logoUrl, // NEW: Resolved logo URL

          // NEW: Validation metadata from RONL Ontology v1.0
          validationStatus: binding.validationStatus?.value as
            'validated' | 'in-review' | 'not-validated' | undefined,
          validatedBy: binding.validatedBy?.value,
          validatedByName: binding.validatedByName?.value, // Already fetched by SPARQL query
          validatedAt: binding.validatedAt?.value,
          validationNote: binding.validationNote?.value,

          inputs: [],
          outputs: [],
        });
      }
    }

    // Each unique DMN requires two additional SPARQL queries (inputs + outputs).
    // This is an intentional N+1 pattern: combining everything into one query would
    // produce a Cartesian product of (services × inputs × outputs) that is
    // exponentially larger and harder to deduplicate correctly.
    const dmns = Array.from(dmnMap.values());
    logger.info(`Processing ${dmns.length} unique DMNs`);

    for (const dmn of dmns) {
      dmn.inputs = await this.getDmnInputs(dmn.id, endpoint);
      dmn.outputs = await this.getDmnOutputs(dmn.id, endpoint);

      // NEW: Add vendor count
      dmn.vendorCount = vendorCounts.get(dmn.id) || 0;

      logger.debug(
        `DMN ${dmn.identifier}: ${dmn.inputs.length} inputs, ${dmn.outputs.length} outputs`
      );
    }

    this.attachServiceLinks(dmns, requirements);

    // Update cache for this endpoint
    this.dmnCacheMap.set(targetEndpoint, {
      data: dmns,
      timestamp: now,
    });

    logger.info(`Cached ${dmns.length} DMNs for 5 minutes`, {
      endpoint: targetEndpoint,
    });

    return dmns;
  }

  /**
   * Get input variables for a specific DMN
   * NEW: Accepts optional endpoint parameter
   * NEW: Fetches schema:value for test data
   *
   * @param dmnId - URI of the DMN model
   * @param endpoint - Optional SPARQL endpoint URL
   * @returns Array of input variables
   */
  private async getDmnInputs(dmnId: string, endpoint?: string): Promise<DmnVariable[]> {
    const query = `
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX schema: <http://schema.org/>

SELECT ?identifier ?title ?type ?description ?value
WHERE {
  ?input cpsv:isRequiredBy <${dmnId}> ;
         dct:identifier ?identifier ;
         dct:title ?title ;
         dct:type ?type .
  
  OPTIONAL { ?input dct:description ?description }
  OPTIONAL { ?input schema:value ?value }
}
ORDER BY ?identifier
  `;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    return bindings.map((b: SparqlResultRow) => {
      const result: DmnVariable = {
        identifier: b.identifier.value,
        title: b.title.value,
        type: b.type.value as 'String' | 'Integer' | 'Boolean' | 'Date' | 'Double',
        description: b.description?.value,
      };

      // Add testValue if schema:value exists
      if (b.value) {
        const rawValue = b.value.value;
        // Convert to appropriate type based on DMN type
        if (result.type === 'Integer') {
          result.testValue = parseInt(rawValue, 10);
        } else if (result.type === 'Double') {
          result.testValue = parseFloat(rawValue);
        } else if (result.type === 'Boolean') {
          result.testValue = rawValue.toLowerCase() === 'true';
        } else {
          result.testValue = rawValue;
        }
      }

      return result;
    });
  }

  /**
   * Get output variables for a specific DMN
   * NEW: Accepts optional endpoint parameter
   * NEW: Fetches schema:value for test data
   *
   * @param dmnId - URI of the DMN model
   * @param endpoint - Optional SPARQL endpoint URL
   * @returns Array of output variables
   */
  private async getDmnOutputs(dmnId: string, endpoint?: string): Promise<DmnVariable[]> {
    const query = `
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX schema: <http://schema.org/>

SELECT ?identifier ?title ?type ?description ?value
WHERE {
  ?output cpsv:produces <${dmnId}> ;
          dct:identifier ?identifier ;
          dct:title ?title ;
          dct:type ?type .
  
  OPTIONAL { ?output dct:description ?description }
  OPTIONAL { ?output schema:value ?value }
}
ORDER BY ?identifier
  `;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    return bindings.map((b: SparqlResultRow) => {
      const result: DmnVariable = {
        identifier: b.identifier.value,
        title: b.title.value,
        type: b.type.value as 'String' | 'Integer' | 'Boolean' | 'Date' | 'Double',
        description: b.description?.value,
      };

      // Add testValue if schema:value exists
      if (b.value) {
        const rawValue = b.value.value;
        // Convert to appropriate type based on DMN type
        if (result.type === 'Integer') {
          result.testValue = parseInt(rawValue, 10);
        } else if (result.type === 'Double') {
          result.testValue = parseFloat(rawValue);
        } else if (result.type === 'Boolean') {
          result.testValue = rawValue.toLowerCase() === 'true';
        } else {
          result.testValue = rawValue;
        }
      }

      return result;
    });
  }

  /**
   * Public wrapper for executing SPARQL queries
   *
   * @param endpoint - SPARQL endpoint URL
   * @param query - SPARQL query string
   * @returns SPARQL query results
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async executeSparqlQuery(endpoint: string, query: string): Promise<any> {
    return this.executeQuery(query, endpoint);
  }

  /**
   * Find chain links between DMNs (alias for backward compatibility)
   * Finds DMNs that can be chained based on matching output/input variables
   * NEW: Accepts optional endpoint parameter
   *
   * @param endpoint - Optional SPARQL endpoint URL
   * @returns Array of chain links
   */
  async findChainLinks(endpoint?: string): Promise<ChainLink[]> {
    logger.info('Discovering chain links', {
      ...(endpoint && { endpoint }),
    });

    const query = `
PREFIX cprmv: <https://cprmv.open-regels.nl/0.3.0/>
PREFIX cprmv041: <https://standaarden.open-regels.nl/standards/cprmv/0.4.1#>
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX dct: <http://purl.org/dc/terms/>

SELECT ?dmn1Identifier ?dmn2Identifier ?variableId ?variableType
WHERE {
  # DMN 1 produces a variable (DecisionModel type: CPRMV 0.3.0 or 0.4.1)
  { ?dmn1 a cprmv:DecisionModel } UNION { ?dmn1 a cprmv041:DecisionModel }
  ?dmn1 dct:identifier ?dmn1Identifier .
  ?output1 cpsv:produces ?dmn1 ;
           dct:identifier ?variableId ;
           dct:type ?variableType .

  # DMN 2 requires the same variable (DecisionModel type: CPRMV 0.3.0 or 0.4.1)
  { ?dmn2 a cprmv:DecisionModel } UNION { ?dmn2 a cprmv041:DecisionModel }
  ?dmn2 dct:identifier ?dmn2Identifier .
  ?input2 cpsv:isRequiredBy ?dmn2 ;
          dct:identifier ?variableId .
  
  # Ensure they're different DMNs
  FILTER(?dmn1 != ?dmn2)
}
ORDER BY ?dmn1Identifier ?dmn2Identifier ?variableId
    `;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    logger.info(`Found ${bindings.length} chain links`);

    return bindings.map((b: SparqlResultRow) => ({
      from: b.dmn1Identifier.value,
      to: b.dmn2Identifier.value,
      variable: b.variableId.value,
      variableType: b.variableType.value,
    }));
  }

  /**
   * Find semantically equivalent variables across DMNs using skos:exactMatch
   * @param endpoint - Optional SPARQL endpoint URL
   * @returns Array of semantic equivalences
   */
  async findSemanticEquivalences(endpoint?: string): Promise<SemanticEquivalence[]> {
    logger.info('Finding semantic equivalences via skos:exactMatch');

    const query = `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX cprmv: <https://cprmv.open-regels.nl/0.3.0/>
PREFIX cprmv041: <https://standaarden.open-regels.nl/standards/cprmv/0.4.1#>

SELECT ?concept1 ?concept1Label ?concept1Notation ?variable1 ?variable1Id ?variable1Type
       ?concept2 ?concept2Label ?concept2Notation ?variable2 ?variable2Id ?variable2Type
       ?sharedConcept ?dmn1 ?dmn1Title ?dmn2 ?dmn2Title
WHERE {
  # First concept with exactMatch
  ?concept1 a skos:Concept ;
            skos:exactMatch ?sharedConcept ;
            skos:prefLabel ?concept1Label ;
            dct:subject ?variable1 .
  
  OPTIONAL { ?concept1 skos:notation ?concept1Notation }
  
  ?variable1 dct:identifier ?variable1Id ;
             dct:type ?variable1Type .
  
  # Determine variable direction for concept1
  {
    ?variable1 a cpsv:Input ;
               cpsv:isRequiredBy ?dmn1 .
  } UNION {
    ?variable1 a cpsv:Output ;
               cpsv:produces ?dmn1 .
  }
  
  { ?dmn1 a cprmv:DecisionModel } UNION { ?dmn1 a cprmv041:DecisionModel }
  ?dmn1 dct:title ?dmn1Title .

  # Second concept with same exactMatch
  ?concept2 a skos:Concept ;
            skos:exactMatch ?sharedConcept ;
            skos:prefLabel ?concept2Label ;
            dct:subject ?variable2 .
  
  OPTIONAL { ?concept2 skos:notation ?concept2Notation }
  
  ?variable2 dct:identifier ?variable2Id ;
             dct:type ?variable2Type .
  
  # Determine variable direction for concept2
  {
    ?variable2 a cpsv:Input ;
               cpsv:isRequiredBy ?dmn2 .
  } UNION {
    ?variable2 a cpsv:Output ;
               cpsv:produces ?dmn2 .
  }
  
  { ?dmn2 a cprmv:DecisionModel } UNION { ?dmn2 a cprmv041:DecisionModel }
  ?dmn2 dct:title ?dmn2Title .

  # Ensure different concepts (but same sharedConcept URI)
  FILTER(?concept1 != ?concept2)
  FILTER(?dmn1 != ?dmn2)
  FILTER(LANG(?dmn1Title) = "nl" || LANG(?dmn1Title) = "")
  FILTER(LANG(?dmn2Title) = "nl" || LANG(?dmn2Title) = "")
}
ORDER BY ?sharedConcept ?dmn1Title ?dmn2Title
`;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    const equivalences: SemanticEquivalence[] = bindings.map((b: SparqlResultRow) => ({
      sharedConcept: b.sharedConcept.value,
      concept1: {
        uri: b.concept1.value,
        label: b.concept1Label.value,
        notation: b.concept1Notation?.value,
        variable: {
          uri: b.variable1.value,
          identifier: b.variable1Id.value,
          type: b.variable1Type.value,
        },
      },
      concept2: {
        uri: b.concept2.value,
        label: b.concept2Label.value,
        notation: b.concept2Notation?.value,
        variable: {
          uri: b.variable2.value,
          identifier: b.variable2Id.value,
          type: b.variable2Type.value,
        },
      },
      dmn1: {
        uri: b.dmn1.value,
        title: b.dmn1Title.value,
      },
      dmn2: {
        uri: b.dmn2.value,
        title: b.dmn2Title.value,
      },
    }));

    logger.info(`Found ${equivalences.length} semantic equivalences`);
    return equivalences;
  }

  /**
   * Enhanced chain link discovery using both exact and semantic matching
   */
  async findEnhancedChainLinks(endpoint?: string): Promise<EnhancedChainLink[]> {
    logger.info('Finding enhanced chain links with semantic matching');

    const query = `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX cprmv: <https://cprmv.open-regels.nl/0.3.0/>
PREFIX cprmv041: <https://standaarden.open-regels.nl/standards/cprmv/0.4.1#>

SELECT DISTINCT ?dmn1 ?dmn1Identifier ?dmn1Title
                ?dmn2 ?dmn2Identifier ?dmn2Title 
                ?outputVar ?outputVarId ?inputVar ?inputVarId ?variableType
                ?matchType ?sharedConcept
WHERE {
  # DMN1 produces output
  ?outputVar a cpsv:Output ;
             cpsv:produces ?dmn1 ;
             dct:identifier ?outputVarId ;
             dct:type ?variableType .
  
  # DMN2 requires input
  ?inputVar a cpsv:Input ;
            cpsv:isRequiredBy ?dmn2 ;
            dct:identifier ?inputVarId ;
            dct:type ?inputVarType .
  
  # Type compatibility
  FILTER(?variableType = ?inputVarType)
  FILTER(?dmn1 != ?dmn2)
  
  # Get DMN metadata (DecisionModel type: CPRMV 0.3.0 or 0.4.1)
  { ?dmn1 a cprmv:DecisionModel } UNION { ?dmn1 a cprmv041:DecisionModel }
  ?dmn1 dct:identifier ?dmn1Identifier ;
        dct:title ?dmn1Title .

  { ?dmn2 a cprmv:DecisionModel } UNION { ?dmn2 a cprmv041:DecisionModel }
  ?dmn2 dct:identifier ?dmn2Identifier ;
        dct:title ?dmn2Title .
  
  # Check for matching via identifier or concept
  OPTIONAL {
    ?outputConcept a skos:Concept ;
                   skos:exactMatch ?conceptUri ;
                   dct:subject ?outputVar .
    
    ?inputConcept a skos:Concept ;
                  skos:exactMatch ?conceptUri ;
                  dct:subject ?inputVar .
  }
  
  # Determine match type and shared concept
  BIND(
    IF(?outputVarId = ?inputVarId && BOUND(?conceptUri), "both",
    IF(?outputVarId = ?inputVarId, "exact",
    IF(BOUND(?conceptUri), "semantic", "none")))
    AS ?matchType
  )
  
  BIND(
    IF(BOUND(?conceptUri), ?conceptUri, ?outputVarId)
    AS ?sharedConcept
  )
  
  # Only return rows where there's a match
  FILTER(?matchType != "none")
}
ORDER BY ?matchType ?dmn1Title ?dmn2Title
`;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    const results: EnhancedChainLink[] = [];

    for (const b of bindings) {
      const matchType = b.matchType.value;

      // If matchType is "both", create two separate entries
      if (matchType === 'both') {
        // Add exact match entry
        results.push({
          dmn1: {
            uri: b.dmn1.value,
            identifier: b.dmn1Identifier.value,
            title: b.dmn1Title.value,
          },
          dmn2: {
            uri: b.dmn2.value,
            identifier: b.dmn2Identifier.value,
            title: b.dmn2Title.value,
          },
          outputVariable: b.outputVarId.value,
          inputVariable: b.inputVarId.value,
          variableType: b.variableType.value,
          matchType: 'exact',
          sharedConcept: b.sharedConcept.value,
        });

        // Add semantic match entry
        results.push({
          dmn1: {
            uri: b.dmn1.value,
            identifier: b.dmn1Identifier.value,
            title: b.dmn1Title.value,
          },
          dmn2: {
            uri: b.dmn2.value,
            identifier: b.dmn2Identifier.value,
            title: b.dmn2Title.value,
          },
          outputVariable: b.outputVarId.value,
          inputVariable: b.inputVarId.value,
          variableType: b.variableType.value,
          matchType: 'semantic',
          sharedConcept: b.sharedConcept.value,
        });
      } else {
        // Single match type
        results.push({
          dmn1: {
            uri: b.dmn1.value,
            identifier: b.dmn1Identifier.value,
            title: b.dmn1Title.value,
          },
          dmn2: {
            uri: b.dmn2.value,
            identifier: b.dmn2Identifier.value,
            title: b.dmn2Title.value,
          },
          outputVariable: b.outputVarId.value,
          inputVariable: b.inputVarId.value,
          variableType: b.variableType.value,
          matchType: matchType as 'exact' | 'semantic',
          sharedConcept: b.sharedConcept.value,
        });
      }
    }

    logger.info(`Found ${results.length} enhanced chain links (exact + semantic)`);
    return results;
  }

  /**
   * Detect cycles in DMN chains using semantic links
   */
  async detectChainCycles(endpoint?: string): Promise<ChainCycle[]> {
    logger.info('Detecting cycles in DMN chains');

    const query = `
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX cpsv: <http://purl.org/vocab/cpsv#>
PREFIX cprmv: <https://cprmv.open-regels.nl/0.3.0/>
PREFIX cprmv041: <https://standaarden.open-regels.nl/standards/cprmv/0.4.1#>

SELECT DISTINCT ?dmn1 ?dmn1Title ?dmn2 ?dmn2Title ?dmn3 ?dmn3Title
                ?var1 ?var2 ?concept1 ?concept2
WHERE {
  # Path: DMN1 → DMN2
  ?output1 a cpsv:Output ;
           cpsv:produces ?dmn1 .
  ?input2 a cpsv:Input ;
          cpsv:isRequiredBy ?dmn2 .
  
  # Match via concept or identifier
  {
    ?output1 dct:identifier ?var1 .
    ?input2 dct:identifier ?var1 .
  } UNION {
    ?concept1 skos:exactMatch ?concept1Uri ;
              dct:subject ?output1 .
    ?concept1b skos:exactMatch ?concept1Uri ;
               dct:subject ?input2 .
  }
  
  # Path: DMN2 → DMN3
  ?output2 a cpsv:Output ;
           cpsv:produces ?dmn2 .
  ?input3 a cpsv:Input ;
          cpsv:isRequiredBy ?dmn3 .
  
  {
    ?output2 dct:identifier ?var2 .
    ?input3 dct:identifier ?var2 .
  } UNION {
    ?concept2 skos:exactMatch ?concept2Uri ;
              dct:subject ?output2 .
    ?concept2b skos:exactMatch ?concept2Uri ;
               dct:subject ?input3 .
  }
  
  # Path: DMN3 → DMN1 (CYCLE!)
  ?output3 a cpsv:Output ;
           cpsv:produces ?dmn3 .
  ?input1 a cpsv:Input ;
          cpsv:isRequiredBy ?dmn1 .
  
  {
    ?output3 dct:identifier ?var3 .
    ?input1 dct:identifier ?var3 .
  } UNION {
    ?concept3 skos:exactMatch ?concept3Uri ;
              dct:subject ?output3 .
    ?concept3b skos:exactMatch ?concept3Uri ;
               dct:subject ?input1 .
  }
  
  { ?dmn1 a cprmv:DecisionModel } UNION { ?dmn1 a cprmv041:DecisionModel }
  ?dmn1 dct:title ?dmn1Title .
  { ?dmn2 a cprmv:DecisionModel } UNION { ?dmn2 a cprmv041:DecisionModel }
  ?dmn2 dct:title ?dmn2Title .
  { ?dmn3 a cprmv:DecisionModel } UNION { ?dmn3 a cprmv041:DecisionModel }
  ?dmn3 dct:title ?dmn3Title .
  
  FILTER(?dmn1 != ?dmn2 && ?dmn2 != ?dmn3 && ?dmn3 != ?dmn1)
}
`;

    const data = await this.executeQuery(query, endpoint);
    const bindings = data.results?.bindings || [];

    return bindings.map((b: SparqlResultRow) => ({
      path: [
        { uri: b.dmn1.value, title: b.dmn1Title.value },
        { uri: b.dmn2.value, title: b.dmn2Title.value },
        { uri: b.dmn3.value, title: b.dmn3Title.value },
      ],
      type: 'three-hop',
    }));
  }

  /**
   * Get vendor implementation count for DMNs
   * Returns a map of DMN URI → vendor count
   *
   * @param endpoint - SPARQL endpoint URL
   * @returns Map of DMN URI to vendor count
   */
  async getVendorCounts(endpoint?: string): Promise<Map<string, number>> {
    try {
      const query = `
PREFIX ronl: <https://regels.overheid.nl/ontology#>

SELECT ?basedOn (COUNT(?vendorService) AS ?vendorCount)
WHERE {
  ?vendorService a ronl:VendorService ;
                 ronl:basedOn ?basedOn .
}
GROUP BY ?basedOn
`;

      const data = await this.executeQuery(query, endpoint);
      const bindings = data.results?.bindings || [];

      const vendorCounts = new Map<string, number>();

      for (const binding of bindings) {
        const dmnUri = binding.basedOn.value;
        const count = parseInt(binding.vendorCount.value, 10);
        vendorCounts.set(dmnUri, count);
      }

      logger.debug(`Fetched vendor counts for ${vendorCounts.size} DMNs`);
      return vendorCounts;
    } catch (error) {
      logger.warn('Failed to fetch vendor counts', {
        error: getErrorMessage(error),
      });
      return new Map();
    }
  }

  /**
   * Every dct:requires pair between services on the endpoint
   * (sgort/ttl-editor#223). The subject is the dependent service, the object
   * the service it relies on. Pairs are deduplicated (a service with titles in
   * several languages yields one row per title; the first title wins) and
   * self-links are dropped.
   *
   * Degrades to an empty list on failure, like getVendorCounts: the links are
   * context only and must never cost the caller its DMN list.
   *
   * @param endpoint - SPARQL endpoint URL
   * @returns The requirement pairs
   */
  async getServiceRequirements(endpoint?: string): Promise<ServiceRequirement[]> {
    try {
      const query = `
PREFIX dct: <http://purl.org/dc/terms/>

SELECT ?service ?serviceTitle ?required ?requiredTitle WHERE {
  ?service dct:requires ?required .
  OPTIONAL { ?service dct:title ?serviceTitle }
  OPTIONAL { ?required dct:title ?requiredTitle }
}
`;

      const data = await this.executeQuery(query, endpoint);
      const bindings = data.results?.bindings || [];

      // A title in several languages gives one row per title, in no fixed
      // order. Keep the best-ranked one so the name does not flip between
      // languages after a cache refresh (#317): @nl, then untagged, then any
      // other language.
      const titleRank = (title: SparqlBinding): number => {
        const lang = title['xml:lang']?.toLowerCase();
        if (lang === 'nl') return 0;
        return lang ? 2 : 1;
      };

      const pairs = new Map<string, ServiceRequirement>();
      const ranks = new Map<string, { service: number; required: number }>();
      for (const binding of bindings) {
        const service = binding.service?.value;
        const required = binding.required?.value;
        if (!service || !required || service === required) continue;

        const key = `${service} ${required}`;
        let pair = pairs.get(key);
        let rank = ranks.get(key);
        if (!pair || !rank) {
          pair = { service, required };
          rank = { service: Infinity, required: Infinity };
          pairs.set(key, pair);
          ranks.set(key, rank);
        }
        // A title is set only when one arrives, so a pair without any keeps
        // no title keys at all (#318).
        const { serviceTitle, requiredTitle } = binding;
        if (serviceTitle?.value && titleRank(serviceTitle) < rank.service) {
          pair.serviceTitle = serviceTitle.value;
          rank.service = titleRank(serviceTitle);
        }
        if (requiredTitle?.value && titleRank(requiredTitle) < rank.required) {
          pair.requiredTitle = requiredTitle.value;
          rank.required = titleRank(requiredTitle);
        }
      }

      logger.debug(`Fetched ${pairs.size} service requirements`);
      return Array.from(pairs.values());
    } catch (error) {
      logger.warn('Failed to fetch service requirements', {
        error: getErrorMessage(error),
      });
      return [];
    }
  }

  /**
   * Set `requires` / `requiredBy` on each DMN from the requirement pairs,
   * matched on the DMN's service URI. "Required by" is derived from the same
   * pairs. A key is set only when its list is non-empty, so a dataset without
   * dct:requires keeps today's response shape.
   */
  private attachServiceLinks(dmns: DmnModel[], requirements: ServiceRequirement[]): void {
    if (requirements.length === 0) return;

    const serviceToDmn = new Map<string, string>();
    for (const dmn of dmns) {
      if (dmn.service && !serviceToDmn.has(dmn.service)) {
        serviceToDmn.set(dmn.service, dmn.identifier);
      }
    }

    const link = (service: string, title?: string): ServiceLink => {
      const dmnIdentifier = serviceToDmn.get(service);
      return {
        service,
        ...(title ? { title } : {}),
        ...(dmnIdentifier ? { dmnIdentifier } : {}),
      };
    };

    // SPARQL rows come back in no fixed order; sort by service URI so a card
    // with several links does not reorder them between refreshes.
    const byService = (a: ServiceLink, b: ServiceLink) =>
      a.service < b.service ? -1 : a.service > b.service ? 1 : 0;

    for (const dmn of dmns) {
      if (!dmn.service) continue;

      const requires = requirements
        .filter((r) => r.service === dmn.service)
        .map((r) => link(r.required, r.requiredTitle))
        .sort(byService);
      const requiredBy = requirements
        .filter((r) => r.required === dmn.service)
        .map((r) => link(r.service, r.serviceTitle))
        .sort(byService);

      if (requires.length > 0) dmn.requires = requires;
      if (requiredBy.length > 0) dmn.requiredBy = requiredBy;
    }
  }

  /**
   * Get a specific DMN by its identifier
   * NEW: Accepts optional endpoint parameter
   *
   * @param identifier - DMN identifier (e.g., "SVB_LeeftijdsInformatie")
   * @param endpoint - Optional SPARQL endpoint URL
   * @returns DMN model or null if not found
   */
  async getDmnByIdentifier(identifier: string, endpoint?: string): Promise<DmnModel | null> {
    logger.debug(`Looking up DMN by identifier: ${identifier}`, {
      ...(endpoint && { endpoint }),
    });

    // Use cached list if available
    const dmns = await this.getAllDmns(endpoint);
    const dmn = dmns.find((d) => d.identifier === identifier) || null;

    if (!dmn) {
      logger.warn(`DMN not found: ${identifier}`);
    }

    return dmn;
  }

  /**
   * Resolve logo URL from filename
   * Fetches assets from TriplyDB and finds matching logo
   *
   * @param logoFilename - Logo filename from RDF (e.g., "Sociale_Verzekeringsbank_logo.png")
   * @param organizationUri - Organization URI for logging
   * @param endpoint - SPARQL endpoint URL
   * @returns Full logo URL with version ID, or undefined if not found
   */
  private async resolveLogoUrl(
    logoFilename: string,
    organizationUri: string,
    endpoint?: string
  ): Promise<string | undefined> {
    try {
      // The SPARQL endpoint URL encodes the account and dataset in its path.
      // Example: <base>/datasets/<account>/facts/services/facts/sparql
      // We extract these segments so we can build the assets API URL without
      // storing them as separate configuration values.
      const match = endpoint?.match(/datasets\/([^/]+)\/([^/]+)/);
      if (!match) {
        logger.debug('Could not extract account/dataset from endpoint', { endpoint });
        return undefined;
      }

      let account: string;
      let dataset: string;
      try {
        // The path segments are still URL-encoded; assetsListUrl encodes them once.
        account = decodeURIComponent(match[1]);
        dataset = decodeURIComponent(match[2]);
      } catch {
        logger.debug('Malformed escape in endpoint', { endpoint });
        return undefined;
      }

      // Clean filename (remove path if present)
      const filename = logoFilename.split('/').pop();
      if (!filename) {
        logger.debug('Invalid logo filename', { logoFilename });
        return undefined;
      }

      // Fetch assets from TriplyDB
      // On the configured instance, not the endpoint's host.
      const assetsUrl = assetsListUrl(account, dataset);
      if (!assetsUrl) {
        logger.debug('Configured TriplyDB base URL refused, not resolving logo');
        return undefined;
      }
      logger.debug('Fetching assets to resolve logo', {
        assetsUrl,
        filename,
        organization: organizationUri,
      });

      const response = await axios.get(assetsUrl, {
        timeout: 5000, // 5 second timeout
      });

      const assets = response.data as Array<{
        assetName: string;
        identifier: string;
        versions: Array<{
          id: string;
          url: string;
          fileSize: number;
        }>;
      }>;

      // Find matching asset by filename
      const matchingAsset = assets.find((a) => a.assetName === filename);

      if (matchingAsset && matchingAsset.versions.length > 0) {
        const logoUrl = matchingAsset.versions[0].url;
        logger.debug('Resolved logo URL', {
          filename,
          logoUrl,
          organization: organizationUri,
        });
        return logoUrl;
      }

      logger.debug('Logo asset not found', {
        filename,
        availableAssets: assets.map((a) => a.assetName),
        organization: organizationUri,
      });
      return undefined;
    } catch (error) {
      logger.warn('Failed to resolve logo URL', {
        logoFilename,
        organization: organizationUri,
        error: getErrorMessage(error),
      });
      return undefined;
    }
  }

  /**
   * Clear DMN list cache (useful for testing or when DMNs are updated)
   * NEW: Can clear all caches or specific endpoint cache
   *
   * @param endpoint - Optional endpoint to clear (if not provided, clears all)
   */
  clearCache(endpoint?: string): void {
    if (endpoint) {
      logger.info('Clearing DMN list cache for endpoint', { endpoint });
      this.dmnCacheMap.delete(endpoint);
    } else {
      logger.info('Clearing all DMN list caches');
      this.dmnCacheMap.clear();
    }
  }

  /**
   * Get cache statistics
   * Returns information about all cached endpoints including age and entry count
   *
   * @returns Object with cache statistics per endpoint
   */
  getCacheStats(): Record<string, { age: number; count: number }> {
    const stats: Record<string, { age: number; count: number }> = {};
    const now = Date.now();

    this.dmnCacheMap.forEach((entry, endpoint) => {
      const age = Math.floor((now - entry.timestamp) / 1000);
      stats[endpoint] = {
        age,
        count: entry.data.length,
      };
    });

    return stats;
  }

  /**
   * Health check - verify TriplyDB is accessible
   * NEW: Accepts optional endpoint parameter
   *
   * @param endpoint - Optional SPARQL endpoint URL
   * @param timeoutMs - Optional bound that cancels the request, not only the wait
   * @returns Health status with latency
   */
  async healthCheck(
    endpoint?: string,
    timeoutMs?: number
  ): Promise<{
    status: 'up' | 'down';
    latency?: number;
    error?: string;
  }> {
    try {
      const startTime = Date.now();
      await this.executeQuery('SELECT ?s ?p ?o WHERE { ?s ?p ?o } LIMIT 1', endpoint, timeoutMs);
      const latency = Date.now() - startTime;

      logger.debug('TriplyDB health check successful', {
        latency,
        ...(endpoint && { endpoint }),
      });

      return { status: 'up', latency };
    } catch (error: unknown) {
      logger.error('TriplyDB health check failed', getErrorDetails(error));

      return {
        status: 'down',
        error: getErrorMessage(error),
      };
    }
  }
}

// Export singleton instance
export const sparqlService = new SparqlService();
export default sparqlService;
