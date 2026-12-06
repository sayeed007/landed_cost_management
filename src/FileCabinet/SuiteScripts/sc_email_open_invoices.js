/**
 * @NApiVersion 2.1
 * @NScriptType ScheduledScript
 * @NModuleScope SameAccount
 *
 * Script Name  : SC | Email Open Invoices
 * Script ID    : customscript_sc_email_open_invoices
 * Description  : Sends one email per recently created invoice that is not
 *                yet flagged as emailed. Scheduled at 2 PM and 9 PM.
 */

define([
    'N/search',
    'N/email',
    'N/record',
    'N/log',
    'N/config',
    'N/render',
    'N/runtime',
    'N/task'
], (search, email, record, log, config, render, runtime, task) => {

    const FIELD_IDS = {
        EMAIL_SENT_FLAG: 'custbody_invoice_email_sent',
        EMAIL_SENT_DATETIME: 'custbody_invoice_email_sent_datetime',
        EMAIL_ERROR: 'custbody_invoice_email_error',
        CUSTOMER_EMAIL: 'email',
        CUSTOMER_ASM_EMAIL: 'custentity_asm_email',
        CUSTOMER_TSO_EMAIL: 'custentity_tso_email'
    };

    const INVOICE_PDF_TEMPLATE_ID = 109;
    const INVOICE_PRINT_FORM_ID = 106;

    const RECORD_TYPES = {
        INVOICE: 'invoice',
        COMPANY_INFO: 'companyinformation'
    };

    const SEARCH_TYPES = {
        CUSTOMER: 'customer',
        SALES_ORDER: 'salesorder',
        TRANSACTION: 'transaction'
    };

    const SEARCH_PAGE_SIZE = 1000;
    const FAILURE_FIELD_MAX_LENGTH = 999;
    // Open and Paid In Full. Pending approval and rejected invoices are not sent.
    const SENDABLE_STATUSES = ['CustInvc:A', 'CustInvc:B'];
    const EMAIL_AUTHOR_ID = -5;
    // Unsent invoices created since this many days ago are picked up, so a missed
    // or failed invoice is retried by the next run. The sent flag prevents repeats.
    const LOOKBACK_DAYS = 2;
    // One invoice costs about 70 governance units (render, send, field updates).
    const MIN_REMAINING_USAGE = 200;

    const LIMIT_CUSTOMER_MAIL_SEND = false;
    const LIMIT_ASM_MAIL_SEND = false;

    const execute = () => {
        log.audit('SCRIPT_START', 'Invoice email scheduled script started.');

        const runState = {
            stage: 'starting',
            invoiceCount: 0,
            sentCount: 0,
            skippedCount: 0,
            failedCount: 0,
            fatalError: ''
        };

        try {
            runState.stage = 'loading_company_info';
            const companyInfo = getCompanyInfo();
            const emailAuthorId = EMAIL_AUTHOR_ID;
            runState.stage = 'searching_invoices';
            const invoices = getInvoicesToEmail();
            runState.invoiceCount = invoices.length;

            if (!invoices.length) {
                runState.stage = 'no_invoices';
                log.audit('NO_INVOICES', 'No qualifying invoices found for this run.');
                return;
            }

            log.audit('INVOICES_READY_FOR_PROCESSING', JSON.stringify({
                invoiceCount: invoices.length
            }));

            runState.stage = 'processing_invoices';

            const script = runtime.getCurrentScript();

            for (const invoiceData of invoices) {
                if (script.getRemainingUsage() < MIN_REMAINING_USAGE) {
                    // Continue only if this run made progress, so permanently
                    // failing invoices cannot cause an endless reschedule.
                    if (runState.sentCount > 0) {
                        reschedule(script);
                    }
                    break;
                }

                try {
                    const result = processInvoice({
                        invoiceData,
                        companyName: companyInfo.companyName,
                        emailAuthorId
                    });

                    if (result === 'sent') {
                        runState.sentCount += 1;
                        continue;
                    }

                    if (result === 'skipped') {
                        runState.skippedCount += 1;
                        continue;
                    }

                    runState.failedCount += 1;
                } catch (invoiceError) {
                    runState.failedCount += 1;

                    const errorMessage = getErrorMessage(invoiceError);
                    log.error(
                        'INVOICE_PROCESS_ERROR',
                        `Invoice ${invoiceData.tranId} (ID ${invoiceData.id}) failed: ${errorMessage}`
                    );
                    logInvoiceFailure(invoiceData.id, errorMessage);
                }
            }

            runState.stage = 'completed';
            log.audit('SCRIPT_COMPLETE', JSON.stringify({
                total: invoices.length,
                sent: runState.sentCount,
                skipped: runState.skippedCount,
                failed: runState.failedCount
            }));
        } catch (fatalError) {
            runState.stage = 'fatal_error';
            runState.fatalError = getErrorMessage(fatalError);
            log.error(
                'FATAL_ERROR',
                `Script-level failure: ${getErrorMessage(fatalError)}\n${fatalError && fatalError.stack ? fatalError.stack : ''}`
            );
        } finally {
            log.audit('RUN_SUMMARY', JSON.stringify(runState));
        }
    };

    function reschedule(script) {
        // No deploymentId: NetSuite picks a free "Not Scheduled" deployment of this
        // script. A timed deployment cannot be resubmitted, so one spare is required.
        const taskId = task.create({
            taskType: task.TaskType.SCHEDULED_SCRIPT,
            scriptId: script.id
        }).submit();

        log.audit('RESCHEDULED', `Usage limit near; remaining invoices continue in task ${taskId}.`);
    }

    // dateFilters lets the historical script reuse this search for an older range.
    function getInvoicesToEmail(dateFilters) {
        const filters = [
            ['type', search.Operator.ANYOF, 'CustInvc'],
            'AND',
            ['status', search.Operator.ANYOF, SENDABLE_STATUSES],
            'AND',
            // Excludes voided invoices, which show as Paid In Full with zero amount.
            ['amount', search.Operator.GREATERTHAN, 0],
            'AND',
            ['mainline', search.Operator.IS, 'T'],
            'AND',
            [FIELD_IDS.EMAIL_SENT_FLAG, search.Operator.IS, 'F'],
            'AND',
            // Relative date keyword: NetSuite resolves it, so no timezone math here.
            ...(dateFilters || [['datecreated', search.Operator.ONORAFTER, `daysago${LOOKBACK_DAYS}`]])
        ];

        const invoiceSearch = search.create({
            type: SEARCH_TYPES.TRANSACTION,
            filters,
            columns: [
                search.createColumn({ name: 'internalid', sort: search.Sort.ASC }),
                search.createColumn({ name: 'tranid' }),
                search.createColumn({ name: 'entity' }),
                search.createColumn({ name: 'total' }),
                search.createColumn({ name: 'createdfrom' }),
                search.createColumn({ name: FIELD_IDS.EMAIL_ERROR })
            ]
        });

        const results = [];
        const pagedData = invoiceSearch.runPaged({ pageSize: SEARCH_PAGE_SIZE });

        pagedData.pageRanges.forEach((pageRange) => {
            const page = pagedData.fetch({ index: pageRange.index });

            page.data.forEach((result) => {
                results.push({
                    id: result.id,
                    tranId: result.getValue({ name: 'tranid' }),
                    customerId: result.getValue({ name: 'entity' }),
                    customerName: result.getText({ name: 'entity' }),
                    total: result.getValue({ name: 'total' }),
                    createdFromId: result.getValue({ name: 'createdfrom' }),
                    createdFromText: result.getText({ name: 'createdfrom' }),
                    emailError: result.getValue({ name: FIELD_IDS.EMAIL_ERROR })
                });
            });
        });

        log.audit('INVOICE_SEARCH_RESULTS', JSON.stringify({
            lookbackDays: LOOKBACK_DAYS,
            count: results.length
        }));

        return results;
    }

    function processInvoice(options) {
        const invoiceData = options.invoiceData;
        const companyName = options.companyName;
        const emailAuthorId = options.emailAuthorId;

        log.debug('PROCESSING_INVOICE', JSON.stringify({
            invoiceId: invoiceData.id,
            tranId: invoiceData.tranId,
            customerId: invoiceData.customerId
        }));

        const customerContact = getCustomerContactDetails(invoiceData.customerId);

        log.audit('CUSTOMER_CONTACT_RESOLVED', JSON.stringify({
            invoiceId: invoiceData.id,
            tranId: invoiceData.tranId,
            customerId: invoiceData.customerId,
            customerEmail: customerContact.customerEmail || '',
            asmEmail: customerContact.asmEmail || '',
            tsoEmail: customerContact.tsoEmail || ''
        }));

        if (!customerContact.tsoEmail) {
            const message = `TSO email is missing for invoice ${invoiceData.tranId} (invoice ID ${invoiceData.id}, customer ID ${invoiceData.customerId}).`;
            log.error('MISSING_TSO_EMAIL', message);
            logInvoiceFailure(invoiceData.id, message);
            return 'skipped';
        }

        const ccCandidates = [];
        if (!LIMIT_CUSTOMER_MAIL_SEND) {
            ccCandidates.push(customerContact.customerEmail);
        }
        if (!LIMIT_ASM_MAIL_SEND) {
            ccCandidates.push(customerContact.asmEmail);
        }

        const ccList = buildRecipientList(customerContact.tsoEmail, ccCandidates);

        const salesOrderNumber = getSalesOrderNumber(
            invoiceData.createdFromId,
            invoiceData.createdFromText
        );

        sendInvoiceEmail({
            authorId: emailAuthorId,
            toEmail: customerContact.tsoEmail,
            ccList,
            tranId: invoiceData.tranId,
            customerName: invoiceData.customerName,
            total: invoiceData.total,
            salesOrderNumber,
            companyName,
            invoiceId: invoiceData.id
        });

        saveSentDetails(invoiceData.id, invoiceData.tranId);
        return 'sent';
    }

    function buildRecipientList(primaryRecipient, emailCandidates) {
        const primaryEmail = normalizeEmail(primaryRecipient);
        const seen = new Set(primaryEmail ? [primaryEmail] : []);

        return (emailCandidates || [])
            .flatMap((value) => String(value || '').split(/[;,]/))
            .map(normalizeEmail)
            .filter((emailValue) => {
                if (!emailValue || seen.has(emailValue)) {
                    return false;
                }

                // One malformed CC would make the whole send fail.
                if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailValue)) {
                    log.error('INVALID_CC_EMAIL_DROPPED', emailValue);
                    return false;
                }

                seen.add(emailValue);
                return true;
            });
    }

    function getCompanyInfo() {
        const fallback = {
            companyName: 'Our Company'
        };

        try {
            const companyInfoRecord = config.load({ type: RECORD_TYPES.COMPANY_INFO });

            return {
                companyName: companyInfoRecord.getValue({ fieldId: 'companyname' }) || fallback.companyName
            };
        } catch (error) {
            log.error('COMPANY_INFO_LOAD_FAILED', getErrorMessage(error));
            return fallback;
        }
    }

    function getCustomerContactDetails(customerId) {
        if (!customerId) {
            return {
                customerEmail: '',
                asmEmail: '',
                tsoEmail: ''
            };
        }

        try {
            const customerFields = search.lookupFields({
                type: SEARCH_TYPES.CUSTOMER,
                id: customerId,
                columns: [
                    FIELD_IDS.CUSTOMER_EMAIL,
                    FIELD_IDS.CUSTOMER_ASM_EMAIL,
                    FIELD_IDS.CUSTOMER_TSO_EMAIL
                ]
            });

            return {
                customerEmail: normalizeEmail(customerFields[FIELD_IDS.CUSTOMER_EMAIL]),
                asmEmail: normalizeEmail(customerFields[FIELD_IDS.CUSTOMER_ASM_EMAIL]),
                tsoEmail: normalizeEmail(customerFields[FIELD_IDS.CUSTOMER_TSO_EMAIL])
            };
        } catch (error) {
            log.error(
                'CUSTOMER_CONTACT_LOOKUP_FAILED',
                `Customer ${customerId} contact lookup failed: ${getErrorMessage(error)}`
            );
            return {
                customerEmail: '',
                asmEmail: '',
                tsoEmail: ''
            };
        }
    }

    function getSalesOrderNumber(createdFromId, createdFromText) {
        if (createdFromText) {
            return String(createdFromText).trim();
        }

        if (!createdFromId) {
            return 'N/A';
        }

        try {
            const sourceFields = search.lookupFields({
                type: SEARCH_TYPES.SALES_ORDER,
                id: createdFromId,
                columns: ['tranid']
            });

            return sourceFields.tranid || 'N/A';
        } catch (error) {
            log.error(
                'SALES_ORDER_LOOKUP_FAILED',
                `Source transaction ${createdFromId} lookup failed: ${getErrorMessage(error)}`
            );
            return 'N/A';
        }
    }

    function sendInvoiceEmail(options) {
        const customerName = options.customerName ? ` for ${options.customerName}` : '';
        const subject = `Your invoice #${options.tranId}${customerName} from ${options.companyName} is ready`;
        const body = [
            'Dear Respected Distributor,',
            '',
            `Please find attached Invoice #${options.tranId} for amount BDT ${options.total} issued against the ${options.salesOrderNumber}.`,
            '',
            'Kindly review the invoice and let us know if you require any further information or clarification.',
            '',
            'Thank you for your continued business!',
            '',
            'Best regards,',
            options.companyName
        ].join('\n');

        let invoicePdf;
        const renderFailures = [];

        try {
            const renderer = render.create();
            renderer.setTemplateById({ id: INVOICE_PDF_TEMPLATE_ID });
            renderer.addRecord({
                templateName: 'record',
                record: record.load({ type: RECORD_TYPES.INVOICE, id: options.invoiceId })
            });
            invoicePdf = renderer.renderAsPdf();
            log.audit('INVOICE_PDF_RENDERED', JSON.stringify({
                invoiceId: options.invoiceId,
                tranId: options.tranId,
                method: 'template',
                templateId: INVOICE_PDF_TEMPLATE_ID
            }));
        } catch (templateRenderError) {
            const templateErrorMessage = getErrorMessage(templateRenderError);
            renderFailures.push(`template: ${templateErrorMessage}`);
            log.error(
                'INVOICE_TEMPLATE_RENDER_FAILED',
                `Template ${INVOICE_PDF_TEMPLATE_ID} failed for invoice ${options.invoiceId}: ${templateErrorMessage}`
            );
        }

        if (!invoicePdf) {
            try {
                invoicePdf = render.transaction({
                    entityId: Number(options.invoiceId),
                    printMode: render.PrintMode.PDF,
                    formId: INVOICE_PRINT_FORM_ID
                });
                log.audit('INVOICE_PDF_RENDERED', JSON.stringify({
                    invoiceId: options.invoiceId,
                    tranId: options.tranId,
                    method: 'transaction',
                    formId: INVOICE_PRINT_FORM_ID
                }));
            } catch (transactionRenderError) {
                const transactionErrorMessage = getErrorMessage(transactionRenderError);
                renderFailures.push(`transaction: ${transactionErrorMessage}`);
                log.error(
                    'INVOICE_TRANSACTION_RENDER_FAILED',
                    `Transaction render failed for invoice ${options.invoiceId}: ${transactionErrorMessage}`
                );
            }
        }

        if (!invoicePdf) {
            // The body promises an attachment, so leave the invoice unsent for a retry.
            throw new Error(`PDF render failed, email not sent. ${renderFailures.join(' | ')}`);
        }

        if (options.tranId) {
            invoicePdf.name = `Invoice-${String(options.tranId).replace(/[\\/:*?"<>|]+/g, '_')}.pdf`;
        }

        const emailOptions = {
            author: options.authorId,
            recipients: [options.toEmail],
            subject,
            body,
            attachments: [invoicePdf],
            relatedRecords: {
                transactionId: Number(options.invoiceId)
            }
        };

        log.audit('EMAIL_COMPOSED', JSON.stringify({
            invoiceId: options.invoiceId,
            tranId: options.tranId,
            authorId: options.authorId,
            to: options.toEmail,
            ccCount: options.ccList ? options.ccList.length : 0,
            subject
        }));

        if (options.ccList && options.ccList.length) {
            emailOptions.cc = options.ccList;
        }

        // if (options.ccList && options.ccList.length) {
        //     emailOptions.cc = [...options.ccList, 'mislam@laxfo.com'];
        // } else {
        //     emailOptions.cc = ['mislam@laxfo.com'];
        // }

        log.audit('EMAIL_SEND_START', JSON.stringify({
            invoiceId: options.invoiceId,
            tranId: options.tranId,
            to: options.toEmail,
            cc: options.ccList || []
        }));

        // Flag first: if the flag cannot be saved, nothing is sent, so a later run
        // can never send the same invoice twice.
        setSentFlag(options.invoiceId, true);

        try {
            email.send(emailOptions);
        } catch (sendError) {
            try {
                setSentFlag(options.invoiceId, false);
            } catch (unflagError) {
                log.error(
                    'INVOICE_STUCK_AS_SENT',
                    `Invoice ${options.tranId} (ID ${options.invoiceId}) was NOT emailed but is still flagged as sent. ` +
                    `Clear the flag manually. ${getErrorMessage(unflagError)}`
                );
            }
            throw sendError;
        }

        log.audit('EMAIL_SENT', JSON.stringify({
            invoiceId: options.invoiceId,
            tranId: options.tranId,
            to: options.toEmail,
            cc: options.ccList || []
        }));
    }

    function setSentFlag(invoiceId, isSent) {
        record.submitFields({
            type: RECORD_TYPES.INVOICE,
            id: invoiceId,
            values: {
                [FIELD_IDS.EMAIL_SENT_FLAG]: isSent
            },
            options: {
                enableSourcing: false,
                ignoreMandatoryFields: true
            }
        });
    }

    function saveSentDetails(invoiceId, tranId) {
        try {
            const optionalValues = {};

            if (FIELD_IDS.EMAIL_SENT_DATETIME) {
                optionalValues[FIELD_IDS.EMAIL_SENT_DATETIME] = new Date();
            }

            if (FIELD_IDS.EMAIL_ERROR) {
                optionalValues[FIELD_IDS.EMAIL_ERROR] = '';
            }

            if (Object.keys(optionalValues).length) {
                record.submitFields({
                    type: RECORD_TYPES.INVOICE,
                    id: invoiceId,
                    values: optionalValues,
                    options: {
                        enableSourcing: false,
                        ignoreMandatoryFields: true
                    }
                });
            }
        } catch (optionalFieldError) {
            log.error(
                'OPTIONAL_SENT_FIELD_UPDATE_FAILED',
                `Invoice ${tranId} was emailed and flagged as sent, but optional sent metadata could not be updated: ` +
                getErrorMessage(optionalFieldError)
            );
        }
    }

    function logInvoiceFailure(invoiceId, errorMessage) {
        if (!FIELD_IDS.EMAIL_ERROR) {
            return;
        }

        try {
            record.submitFields({
                type: RECORD_TYPES.INVOICE,
                id: invoiceId,
                values: {
                    [FIELD_IDS.EMAIL_ERROR]: String(errorMessage || '').substring(0, FAILURE_FIELD_MAX_LENGTH)
                },
                options: {
                    enableSourcing: false,
                    ignoreMandatoryFields: true
                }
            });
        } catch (error) {
            log.error(
                'FAILURE_LOGGING_FAILED',
                `Could not write failure details to invoice ${invoiceId}: ${getErrorMessage(error)}`
            );
        }
    }

    function normalizeEmail(value) {
        if (!value || typeof value !== 'string') {
            return '';
        }

        return value.trim().toLowerCase();
    }

    function getErrorMessage(error) {
        if (!error) {
            return 'Unknown error';
        }

        if (error.message) {
            return error.message;
        }

        return String(error);
    }

    return {
        execute,
        // Used by sc_email_historical_invoices.js
        LOOKBACK_DAYS,
        EMAIL_AUTHOR_ID,
        getInvoicesToEmail,
        getCompanyInfo,
        processInvoice,
        logInvoiceFailure
    };
});
