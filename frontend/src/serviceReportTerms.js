// Keep earlier report versions intact for signature verification.
export const serviceReportVersion = 'service-report-2026-12-30'

export function usesServiceReportTerms(report) {
  return report.serviceType === 'On-Call Service' || report.serviceType === 'Project'
}

export function withServiceReportTerms(report) {
  return usesServiceReportTerms(report) && !report.serviceReportVersion
    ? { ...report, serviceReportVersion } : report
}

export const serviceReportTerms = [
  {
    title: 'Service Working Hours',
    description: "iTech Smart Solutions India (P) Ltd. will provide services upon customer request during regular working hours, from 09:30 AM to 07:30 PM, subject to operational feasibility. Services will not be available on Sundays and public holidays.",
  },
  {
    title: 'Payment Terms',
    description: "No credit facility is available for chargeable service jobs. All repaired or serviced products will be handed over only after receipt of full payment. Payments must be made in cash, UPI, Bank Account Transfer, Demand Draft (DD) drawn in favour of \"iTech Smart Solutions India (P) Ltd.\", unless otherwise agreed in writing.",
  },
  {
    title: 'Product Collection and Uncollected Products',
    description: "Customers are required to collect their products within 30 days from the date of delivery notification or within 60 days from the date of product receipt, as applicable. The company will issue reminders to customers wherever reasonably possible through the registered contact details. Any product remaining uncollected beyond the stipulated period will be subject to the company's uncollected-product policy and applicable legal requirements. The company reserves the right to take appropriate action, including disposal or scrapping of uncollected products, only after providing proper written notice to the customer and completing all procedures required under applicable laws. Customers are advised to collect their products within the specified period to avoid inconvenience, additional storage-related charges (if applicable), or further action in accordance with applicable laws.",
  },
  {
    title: 'Physical Verification',
    description: "Customers must physically inspect and verify their products at the time of collection. Any visible damage, missing accessories, or discrepancies must be immediately brought to the attention of the iTech Service Center representative before accepting or acknowledging receipt of the product. Once the product has been inspected and accepted by the customer, the company will not be responsible for any subsequent physical damage or missing accessories, except where liability cannot be excluded under applicable law.",
  },
  {
    title: 'Repair Warranty',
    description: "Unless specifically mentioned in the service invoice, repairs do not carry any additional warranty. Where a repair warranty is provided, it will be limited to the specific parts or services expressly mentioned in the invoice and will be subject to the stated warranty conditions.",
  },
  {
    title: 'Data Backup',
    description: "Customers are solely responsible for backing up all important data before submitting their products for service. The company will not be responsible for data loss arising from service activities, except where liability cannot be excluded under applicable law.",
  },
  {
    title: 'Data and Productivity Loss',
    description: "iTech Smart Solutions India (P) Ltd. shall not be responsible for indirect or consequential losses, including business interruption, loss of productivity, or loss of data arising from equipment failure or service activities, to the extent permitted by applicable law.",
  },
  {
    title: 'Non-Serviceable Products',
    description: "If a product is declared non-serviceable due to technical issues, severe physical damage, unavailability of spare parts, or at the customer's request to discontinue the service, the company may not be able to restore the product to its original working condition as it was at the time of submission. The company will inform the customer of the technical findings and the reasons for declaring the product non-serviceable. The company shall not be held responsible for the inability to repair or restore such products due to the above-mentioned limitations, except where liability cannot be excluded under applicable law.",
  },
  {
    title: 'Software Installation and Third-Party Software',
    description: "Customers requesting software installation, operating system installation, or software-related services must provide genuine, legally licensed software along with valid license keys, activation credentials, or other required licensing information, wherever applicable. iTech Smart Solutions India (P) Ltd. shall not be responsible for any issues, damages, legal consequences, licensing violations, activation failures, or compatibility problems arising from the use or installation of unlicensed, pirated, counterfeit, unauthorized, or third-party software. The company shall not be responsible for third-party software licensing restrictions, subscription requirements, activation issues, or application compatibility problems occurring during or after the service, to the extent permitted under applicable law.",
  },
  {
    title: 'Minimum Service Charges',
    description: "For products returned at the customer's request, or where repairs are not completed, minimum inspection, diagnosis, or service charges may apply in accordance with the company's applicable service charge policy. Such charges will be communicated to the customer in advance.",
  },
  {
    title: 'Customer Approval',
    description: "Any additional repair work or replacement of spare parts beyond the initially approved scope of service will be carried out only after obtaining the customer's approval.",
  },
  {
    title: 'Spare Parts Availability',
    description: "Repair timelines are subject to the availability of genuine or compatible spare parts. Delays arising from spare parts procurement or supplier availability may extend the estimated service completion date.",
  },
  {
    title: 'Service Estimate',
    description: "The initial service estimate is indicative and may change depending on the actual technical condition of the product. Any revised estimate or additional charges will be communicated to the customer for approval before proceeding with the additional work.",
  },
  {
    title: 'Accessories and Components',
    description: "Customers must declare and submit all accessories, including chargers, adapters, cables, batteries, and other components, at the time of product submission. All accessories received will be recorded in the Product Receipt Note (PRN).",
  },
  {
    title: 'Physical Condition',
    description: "The physical condition of the product, including scratches, dents, cracks, broken parts, and other visible damages, will be recorded in the Product Receipt Note at the time of receipt.",
  },
  {
    title: 'Liquid and Physical Damage',
    description: "Products affected by liquid spills, accidental damage, electrical surges, or unauthorized repairs may require additional diagnosis and repair charges. Such charges will be communicated to the customer before proceeding with the repair.",
  },
  {
    title: 'Software and Operating System Services',
    description: "Software installation, operating system reinstallation, formatting, driver installation, and data recovery will be treated as separate chargeable services unless specifically included in the approved service quotation.",
  },
  {
    title: 'Customer Communication',
    description: "Customers are responsible for providing accurate and updated contact details, including their mobile number and email address, to receive service updates, repair estimates, approval requests, and product collection notifications.",
  },
  {
    title: 'Warranty Exclusions',
    description: "Any existing manufacturer warranty on the product may be affected by unauthorized repairs, tampering, or other activities, depending on the manufacturer's warranty policy. Customers are advised to check their manufacturer's warranty terms before authorizing repairs.",
  },
  {
    title: 'Service Completion',
    description: "Service completion timelines are estimates only and may vary depending on the nature of the fault, technical complexity, diagnostic requirements, and availability of spare parts. The company will make reasonable efforts to complete the service within the estimated timeframe.",
  },
  {
    title: 'Minimum Service Charges',
    description: "A minimum service/inspection charge will be applicable for every product received for service, irrespective of whether the product is repaired, the customer proceeds with the repair, or the product is found to be non-repairable. The applicable minimum charges will be communicated to the customer.",
  },
  {
    title: 'Limitation of Liability',
    description: "The company's liability, wherever applicable, shall be determined in accordance with the nature of the service provided and applicable laws. Nothing contained in these terms and conditions shall exclude or restrict any statutory rights or remedies available to consumers under applicable law.",
  },
  {
    title: 'Acceptance of Terms & Conditions',
    description: "The customer's signature on the Product Receipt Note (PRN) or Service Request Form confirms that the customer has read, understood, and agreed to these Service Terms & Conditions, subject to applicable laws and statutory consumer rights.",
  },
]
