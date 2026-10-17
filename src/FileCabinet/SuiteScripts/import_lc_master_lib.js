/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 *
 * Import LC Master - shared landed cost allocation (pure, no record I/O).
 *
 * Rules (confirmed with the business):
 * - Quantity: Item Receipt linked line -> Qty Received; otherwise Qty Expected (falls back to Received).
 * - Cost is shared by value (Qty x PO Rate). Each Item Receipt is its own shipment; lines with no
 *   Item Receipt form one more shipment.
 * - A cost row with no Item Receipt (or one that matches no item line) is spread across all
 *   shipments by value, so the total landed cost is always fully allocated.
 * - No cost or no value -> zeros are returned, so stale values are never left on a line.
 */
define([], function () {

    function toNumber(value) {
        if (value === null || value === undefined || value === '') return 0;
        const parsed = Number(String(value).replace(/,/g, ''));
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function lineQuantity(item) {
        const received = toNumber(item.qtyReceived);
        return item.irRef ? received : (toNumber(item.qtyExpected) || received);
    }

    /**
     * @param {Array<{poRate, qtyReceived, qtyExpected, irRef}>} items
     * @param {Array<{amount, irRef}>} costs
     * @returns {Array<{quantity, unitLandedCost, totalUnitCost, amount}>} one entry per item, same order
     */
    function allocate(items, costs) {
        const lines = items.map(function (item) {
            const quantity = lineQuantity(item);
            const poRate = toNumber(item.poRate);
            return { quantity: quantity, poRate: poRate, group: item.irRef ? String(item.irRef) : '', value: quantity * poRate };
        });

        const groupValue = {};
        let totalValue = 0;
        lines.forEach(function (l) {
            groupValue[l.group] = (groupValue[l.group] || 0) + l.value;
            totalValue += l.value;
        });

        const groupCost = {};
        let sharedCost = 0;
        costs.forEach(function (cost) {
            const amount = toNumber(cost.amount);
            const group = cost.irRef ? String(cost.irRef) : '';
            // a shipment with no value cannot carry its cost, so that cost is shared instead of lost
            if (group && groupValue[group] > 0) {
                groupCost[group] = (groupCost[group] || 0) + amount;
            } else {
                sharedCost += amount;
            }
        });

        return lines.map(function (l) {
            const gValue = groupValue[l.group];
            const gCost = (groupCost[l.group] || 0) + (totalValue > 0 ? sharedCost * gValue / totalValue : 0);
            const ratio = gValue > 0 ? gCost / gValue : 0;
            const unitLandedCost = l.poRate * ratio;
            const totalUnitCost = l.poRate + unitLandedCost;
            return {
                quantity: l.quantity,
                unitLandedCost: unitLandedCost,
                totalUnitCost: totalUnitCost,
                amount: totalUnitCost * l.quantity
            };
        });
    }

    return { toNumber: toNumber, allocate: allocate };
});
