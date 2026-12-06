/**
 * @NApiVersion 2.1
 * @NScriptType MapReduceScript
 * @NModuleScope SameAccount
 *
 * Script Name  : SC | Email Historical Invoices
 * Script ID    : customscript_sc_email_hist_invoices
 * Description  : Sends invoices that were never emailed and are older than the
 *                window of the daily script. Run manually. Search filters, email
 *                content and sent-flag handling come from sc_email_open_invoices.js,
 *                which must be uploaded to the same folder.
 *
 * Deployment parameters:
 *   custscript_hist_days_back    Integer   How far back to look, e.g. 30. Required.
 *   custscript_hist_max_invoices Integer   Most invoices sent per run. Default 100.
 *   custscript_hist_live_send    Checkbox  Unchecked = dry run, nothing is sent.
 */

define([
    'N/search',
    'N/log',
    'N/runtime',
    './sc_email_open_invoices'
], (search, log, runtime, daily) => {

    const PARAMS = {
        DAYS_BACK: 'custscript_hist_days_back',
        MAX_INVOICES: 'custscript_hist_max_invoices',
        LIVE_SEND: 'custscript_hist_live_send'
    };
    const DEFAULT_MAX_INVOICES = 100;
    const EMAIL_SENT_FLAG = 'custbody_invoice_email_sent';

    const getParameter = (name) => runtime.getCurrentScript().getParameter({ name });

    const isLiveSend = () => {
        const value = getParameter(PARAMS.LIVE_SEND);
        return value === true || value === 'T';
    };

    const getInputData = () => {
        const daysBack = Number(getParameter(PARAMS.DAYS_BACK));
        const maxInvoices = Number(getParameter(PARAMS.MAX_INVOICES)) || DEFAULT_MAX_INVOICES;

        if (!Number.isInteger(daysBack) || daysBack <= daily.LOOKBACK_DAYS) {
            throw new Error(`${PARAMS.DAYS_BACK} must be a whole number greater than ${daily.LOOKBACK_DAYS}.`);
        }

        // Newer invoices belong to the daily script, so the two never overlap.
        const invoices = daily.getInvoicesToEmail([
            ['datecreated', search.Operator.ONORAFTER, `daysago${daysBack}`],
            'AND',
            ['datecreated', search.Operator.BEFORE, `daysago${daily.LOOKBACK_DAYS}`]
        ]);

        // Invoices that already failed go last, so they cannot use up every run.
        invoices.sort((a, b) => Number(Boolean(a.emailError)) - Number(Boolean(b.emailError)));
        const batch = invoices.slice(0, maxInvoices);

        log.audit('HISTORICAL_INPUT', JSON.stringify({
            liveSend: isLiveSend(),
            daysBack,
            found: invoices.length,
            inThisRun: batch.length
        }));

        return batch;
    };

    const map = (context) => {
        const invoiceData = JSON.parse(context.value);

        if (!isLiveSend()) {
            log.audit('DRY_RUN_INVOICE', JSON.stringify({
                id: invoiceData.id,
                tranId: invoiceData.tranId,
                customer: invoiceData.customerName,
                previousError: invoiceData.emailError
            }));
            context.write('dryrun', invoiceData.id);
            return;
        }

        try {
            // NetSuite can rerun map after an interruption, or the daily script may
            // have sent this invoice since the search ran.
            const current = search.lookupFields({
                type: 'invoice',
                id: invoiceData.id,
                columns: [EMAIL_SENT_FLAG]
            });

            if (current[EMAIL_SENT_FLAG] === true) {
                context.write('already_sent', invoiceData.id);
                return;
            }

            const result = daily.processInvoice({
                invoiceData,
                companyName: daily.getCompanyInfo().companyName,
                emailAuthorId: daily.EMAIL_AUTHOR_ID
            });

            context.write(result, invoiceData.id);
        } catch (error) {
            const message = error && error.message ? error.message : String(error);
            log.error('HISTORICAL_INVOICE_FAILED', `Invoice ${invoiceData.tranId} (ID ${invoiceData.id}): ${message}`);
            daily.logInvoiceFailure(invoiceData.id, message);
            context.write('failed', invoiceData.id);
        }
    };

    const summarize = (summary) => {
        const totals = {};

        summary.output.iterator().each((key) => {
            totals[key] = (totals[key] || 0) + 1;
            return true;
        });

        if (summary.inputSummary.error) {
            log.error('HISTORICAL_INPUT_ERROR', summary.inputSummary.error);
        }

        summary.mapSummary.errors.iterator().each((key, error) => {
            log.error('HISTORICAL_MAP_ERROR', `${key}: ${error}`);
            return true;
        });

        log.audit('HISTORICAL_SUMMARY', JSON.stringify(totals));
    };

    return { getInputData, map, summarize };
});
