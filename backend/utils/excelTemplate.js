// ==========================================================
// Excel upload templates with drop-down lists.
// SheetJS (community) cannot write data validation, so the workbook is
// written normally and the <dataValidations> block is added to the
// sheet XML inside the .xlsx zip afterwards.
// ==========================================================
const XLSX = require('xlsx');

// Elements that must come AFTER <dataValidations> in a worksheet (OOXML order).
const AFTER_VALIDATIONS = ['<hyperlinks', '<printOptions', '<pageMargins', '<pageSetup', '<headerFooter',
  '<rowBreaks', '<colBreaks', '<customProperties', '<cellWatches', '<ignoredErrors', '<smartTags',
  '<drawing', '<legacyDrawing', '<picture', '<oleObjects', '<controls', '<webPublishItems', '<tableParts', '<extLst'];

const escapeXml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * @param {Buffer} xlsxBuffer
 * @param {number} sheetNumber - 1-based sheet position
 * @param {{sqref: string, formula: string, title?: string, message?: string, strict?: boolean}[]} validations
 *   formula: a range like "Lists!$A$2:$A$6" (no leading "=")
 *   strict: true (default) = only list values; false = the list is a
 *   suggestion and anything else may be typed (e.g. a manager's name)
 * @returns {Buffer}
 */
function addListValidations(xlsxBuffer, sheetNumber, validations) {
  if (!validations.length) return xlsxBuffer;
  const cfb = XLSX.CFB.read(xlsxBuffer, { type: 'buffer' });
  const index = cfb.FullPaths.findIndex((p) => p.endsWith(`xl/worksheets/sheet${sheetNumber}.xml`));
  if (index < 0) return xlsxBuffer;
  const entry = cfb.FileIndex[index];
  const xml = Buffer.from(entry.content).toString('utf8');

  const block = `<dataValidations count="${validations.length}">${validations.map((v) => (
    `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="${v.strict === false ? 0 : 1}" errorStyle="${v.strict === false ? 'information' : 'stop'}"`
    + ` errorTitle="${escapeXml(v.title || 'Not in the list')}" error="${escapeXml(v.message || 'Pick a value from the drop-down list.')}"`
    + ` sqref="${v.sqref}"><formula1>${escapeXml(v.formula)}</formula1></dataValidation>`
  )).join('')}</dataValidations>`;

  const positions = AFTER_VALIDATIONS.map((tag) => xml.indexOf(tag)).filter((p) => p >= 0);
  const at = positions.length ? Math.min(...positions) : xml.lastIndexOf('</worksheet>');
  const updated = xml.slice(0, at) + block + xml.slice(at);

  entry.content = Buffer.from(updated, 'utf8');
  entry.size = entry.content.length;
  return XLSX.CFB.write(cfb, { type: 'buffer', fileType: 'zip' });
}

module.exports = { addListValidations };
