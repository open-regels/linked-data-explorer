import axios from 'axios';
import { VendorService as VendorServiceType } from '../types/vendor.types'; // Renamed import to avoid conflict
import logger from '../utils/logger';
import { getErrorMessage } from '../utils/errors';
import { assetsListUrl, classifyAssetUrl, isConfiguredAssetHost } from '../utils/triplydbAssets';
import { sparqlService } from './sparql.service';

/**
 * Service for managing vendor implementations
 * Fetches vendor services based on reference DMNs
 */
class VendorServiceImpl {
  /**
   * Get all vendor services for a specific endpoint
   *
   * @param endpoint - SPARQL endpoint URL
   * @returns Array of vendor services
   */
  async getAllVendorServices(endpoint?: string): Promise<VendorServiceType[]> {
    try {
      logger.info('Fetching all vendor services', {
        ...(endpoint && { endpoint }),
      });

      const query = `
PREFIX ronl: <https://regels.overheid.nl/ontology#>
PREFIX dct: <http://purl.org/dc/terms/>
PREFIX schema: <http://schema.org/>
PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX skos: <http://www.w3.org/2004/02/skos/core#>

SELECT DISTINCT ?vendorService ?basedOn ?basedOnIdentifier
                ?implementedBy 
                (SAMPLE(?implementedByName_) AS ?implementedByName)
                (SAMPLE(?providerName_) AS ?providerName)
                (SAMPLE(?providerLogo_) AS ?providerLogo)
                (SAMPLE(?providerHomepage_) AS ?providerHomepage)
                (SAMPLE(?contactName_) AS ?contactName)
                (SAMPLE(?contactEmail_) AS ?contactEmail)
                (SAMPLE(?contactTelephone_) AS ?contactTelephone)
                (SAMPLE(?serviceUrl_) AS ?serviceUrl)
                (SAMPLE(?license_) AS ?license)
                (SAMPLE(?accessType_) AS ?accessType)
                (SAMPLE(?description_) AS ?description)
WHERE {
  ?vendorService a ronl:VendorService ;
                 ronl:basedOn ?basedOn .
  
  # Get reference DMN identifier
  OPTIONAL {
    ?basedOn dct:identifier ?basedOnIdentifier .
  }
  
  # Implementation platform
  OPTIONAL { 
    ?vendorService ronl:implementedBy ?implementedBy .
    # Try to get platform name (prefer Dutch, fallback to any language)
    OPTIONAL {
      ?implementedBy skos:prefLabel ?implementedByName_ .
      FILTER(LANG(?implementedByName_) = "nl" || LANG(?implementedByName_) = "" || !isLiteral(?implementedByName_))
    }
  }
  
  # Vendor provider organization
  OPTIONAL {
    ?vendorService schema:provider ?provider .
    
    OPTIONAL { ?provider schema:name ?providerName_ }
    OPTIONAL { ?provider schema:image ?providerLogo_ }
    OPTIONAL { ?provider foaf:homepage ?providerHomepage_ }
    
    # Contact point (use blank node or URI)
    OPTIONAL {
      ?provider schema:contactPoint ?contact .
      OPTIONAL { ?contact schema:name ?contactName_ }
      OPTIONAL { ?contact schema:email ?contactEmail_ }
      OPTIONAL { ?contact schema:telephone ?contactTelephone_ }
    }
  }
  
  # Service details
  OPTIONAL { ?vendorService schema:url ?serviceUrl_ }
  OPTIONAL { ?vendorService schema:license ?license_ }
  OPTIONAL { ?vendorService ronl:accessType ?accessType_ }
  OPTIONAL { 
    ?vendorService dct:description ?description_ .
    FILTER(LANG(?description_) = "nl" || LANG(?description_) = "" || !isLiteral(?description_))
  }
}
GROUP BY ?vendorService ?basedOn ?basedOnIdentifier ?implementedBy
ORDER BY ?basedOnIdentifier ?providerName
`;

      // Use the public executeSparqlQuery method instead of private executeQuery
      const data = await sparqlService.executeSparqlQuery(endpoint || '', query);
      const bindings = data.results?.bindings || [];

      logger.info(`Found ${bindings.length} vendor service records`);

      // Group by vendor service URI to handle any remaining duplicates
      const vendorMap = new Map<string, VendorServiceType>();

      for (const binding of bindings) {
        const id = binding.vendorService.value;

        if (!vendorMap.has(id)) {
          // Resolve logo URL if present
          let logoUrl: string | undefined;
          if (binding.providerLogo?.value) {
            const logoValue = binding.providerLogo.value.trim();

            logger.debug('Processing vendor logo', {
              vendorService: id,
              logoValue,
            });

            // ALWAYS try to resolve - handles relative paths, incomplete URLs, and complete URLs
            logoUrl = await this.resolveVendorLogo(logoValue, endpoint);

            if (!logoUrl) {
              logger.warn('Failed to resolve vendor logo', {
                vendorService: id,
                logoValue,
              });
            } else {
              logger.debug('Successfully resolved vendor logo', {
                vendorService: id,
                input: logoValue,
                output: logoUrl,
              });
            }
          }

          vendorMap.set(id, {
            id,
            basedOn: binding.basedOn.value,
            basedOnIdentifier: binding.basedOnIdentifier?.value,
            implementedBy: binding.implementedBy?.value,
            implementedByName: binding.implementedByName?.value,
            provider: {
              name: binding.providerName?.value || 'Unknown Vendor',
              logoUrl,
              homepage: binding.providerHomepage?.value,
              contactPoint: {
                name: binding.contactName?.value,
                email: binding.contactEmail?.value,
                telephone: binding.contactTelephone?.value,
              },
            },
            serviceUrl: binding.serviceUrl?.value,
            license: binding.license?.value,
            accessType: binding.accessType?.value,
            description: binding.description?.value,
          });
        }
      }

      const vendorServices = Array.from(vendorMap.values());
      logger.info(`Processed ${vendorServices.length} unique vendor services`);

      return vendorServices;
    } catch (error) {
      logger.error('Error fetching vendor services', {
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  /**
   * Get vendor services for a specific DMN
   *
   * @param dmnId - DMN identifier or URI
   * @param endpoint - SPARQL endpoint URL
   * @returns Array of vendor services for this DMN
   */
  async getVendorServicesForDmn(dmnId: string, endpoint?: string): Promise<VendorServiceType[]> {
    try {
      logger.info('Fetching vendor services for DMN', { dmnId });

      const allVendors = await this.getAllVendorServices(endpoint);

      // Filter by DMN identifier or URI
      const filtered = allVendors.filter(
        (vendor) =>
          vendor.basedOnIdentifier === dmnId ||
          vendor.basedOn === dmnId ||
          vendor.basedOn.endsWith(`/${dmnId}/dmn`)
      );

      logger.info(`Found ${filtered.length} vendor services for DMN ${dmnId}`);
      return filtered;
    } catch (error) {
      logger.error('Error fetching vendor services for DMN', {
        dmnId,
        error: getErrorMessage(error),
      });
      throw error;
    }
  }

  /**
   * Resolve vendor logo URL from relative path or incomplete TriplyDB URL
   * Uses same approach as DMN logo resolution
   *
   * @param logoPath - Path from RDF (relative path or incomplete URL)
   * @param endpoint - SPARQL endpoint URL
   * @returns Full logo URL with version ID or undefined
   */
  /**
   * Resolve a vendor logo stored in the RDF graph to a versioned TriplyDB asset URL.
   *
   * TriplyDB asset URLs contain a content-addressable version ID that changes every
   * time the asset is updated. The RDF graph may store any of three forms:
   *   1. A complete versioned URL  — returned as-is (already usable by browsers).
   *   2. An incomplete TriplyDB URL without version ID  — must be resolved via the
   *      assets API to retrieve the latest version's URL.
   *   3. A bare filename / relative path  — treated the same as (2).
   *   4. Any other absolute URL (e.g. a vendor's own CDN)  — returned as-is.
   *
   * Resolution calls the TriplyDB assets API once per unique vendor service; results
   * are not cached here because the caller deduplicates vendor services by URI before
   * invoking this method.
   */
  private async resolveVendorLogo(
    logoPath: string,
    endpoint?: string
  ): Promise<string | undefined> {
    try {
      // Case 1: already a complete TriplyDB versioned URL — use directly.
      // Pattern: <base>/datasets/{account}/{dataset}/assets/{id}/{versionId}
      const kind = classifyAssetUrl(logoPath);
      if (kind === 'complete') {
        logger.debug('Vendor logo is already complete URL', { logoPath });
        return logoPath;
      }

      // Case 2: incomplete TriplyDB URL — we know the filename but not the version ID.
      // Pattern: <UI host>/{account}/{dataset}/assets/{filename}
      const isIncompleteUrl = kind === 'incomplete';
      // An asset-shaped URL on a host that is not our instance (a vendor's own
      // CDN) is kept as it is when our instance cannot resolve it; that host is
      // never fetched.
      const unresolved = isIncompleteUrl && !isConfiguredAssetHost(logoPath) ? logoPath : undefined;

      // Extract the bare filename from whichever format was provided.
      const filename = logoPath.split('/').pop();
      if (!filename) {
        logger.debug('Could not extract filename from logo path', { logoPath });
        return undefined;
      }

      // Case 4: an external URL that isn't a TriplyDB asset — return as-is.
      if (!isIncompleteUrl && (logoPath.startsWith('http://') || logoPath.startsWith('https://'))) {
        logger.debug('Vendor logo is external URL, returning as-is', { logoPath });
        return logoPath;
      }

      // Extract account and dataset from endpoint
      const match = endpoint?.match(/datasets\/([^/]+)\/([^/]+)/);
      if (!match) {
        logger.debug('Could not extract account/dataset from endpoint', { endpoint });
        return unresolved;
      }

      let account: string;
      let dataset: string;
      try {
        // The path segments are still URL-encoded; assetsListUrl encodes them once.
        account = decodeURIComponent(match[1]);
        dataset = decodeURIComponent(match[2]);
      } catch {
        logger.debug('Malformed escape in endpoint', { endpoint });
        return unresolved;
      }

      // Fetch assets from TriplyDB
      // On the configured instance, never the host of the logo URL or endpoint.
      const assetsUrl = assetsListUrl(account, dataset);
      if (!assetsUrl) {
        logger.debug('Configured TriplyDB base URL refused, not resolving vendor logo');
        return unresolved;
      }

      logger.debug('Fetching assets to resolve vendor logo', {
        assetsUrl,
        filename,
        logoPath,
      });

      const response = await axios.get(assetsUrl, {
        timeout: 5000, // 5 second timeout
      });

      // Type the assets response
      interface TriplyAsset {
        assetName: string;
        identifier: string;
        versions: Array<{
          id: string;
          url: string;
          fileSize: number;
        }>;
      }

      const assets = response.data as TriplyAsset[];

      // Find matching asset by filename
      const matchingAsset = assets.find((a) => a.assetName === filename);

      if (matchingAsset && matchingAsset.versions?.length > 0) {
        const resolvedUrl = matchingAsset.versions[0].url;
        logger.debug('Resolved vendor logo URL', {
          filename,
          input: logoPath,
          output: resolvedUrl,
        });
        return resolvedUrl;
      }

      logger.debug('Vendor logo asset not found', {
        filename,
        availableAssets: assets.map((a) => a.assetName),
      });
      return unresolved;
    } catch (error) {
      logger.warn('Failed to resolve vendor logo URL', {
        logoPath,
        error: getErrorMessage(error),
      });
      return classifyAssetUrl(logoPath) === 'incomplete' && !isConfiguredAssetHost(logoPath)
        ? logoPath
        : undefined;
    }
  }
}

// Export singleton instance
export const vendorService = new VendorServiceImpl();
export default vendorService;
