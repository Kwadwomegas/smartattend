<?php
// ============================================================
// SmartAttend — Minimal XLSX Writer (no Composer dependency)
// Generates a valid .xlsx file from a 2-D array of rows.
// Supports string, number, and date cell types.
// ============================================================

class XLSXWriter {

    private array $headers = [];
    private array $rows    = [];
    private array $types   = [];

    /**
     * @param array  $headers  ['Column A', 'Column B', ...]
     * @param array  $types    Matching type per header: 'string'|'number'|'date'
     */
    public function __construct(array $headers, array $types = []) {
        $this->headers = $headers;
        $this->types   = $types ?: array_fill(0, count($headers), 'string');
    }

    public function addRow(array $row): void {
        $this->rows[] = array_values($row);
    }

    public function addRows(array $rows): void {
        foreach ($rows as $r) $this->addRow($r);
    }

    /** Write the XLSX to a file path and return byte count. */
    public function writeToFile(string $path): int {
        $zip  = new ZipArchive();
        $temp = tempnam(sys_get_temp_dir(), 'xlsx_');
        $zip->open($temp, ZipArchive::CREATE | ZipArchive::OVERWRITE);

        $zip->addFromString('[Content_Types].xml',     $this->contentTypes());
        $zip->addFromString('_rels/.rels',             $this->rootRels());
        $zip->addFromString('xl/workbook.xml',         $this->workbook());
        $zip->addFromString('xl/_rels/workbook.xml.rels', $this->workbookRels());
        $zip->addFromString('xl/styles.xml',           $this->styles());
        $zip->addFromString('xl/sharedStrings.xml',    $this->sharedStrings());
        $zip->addFromString('xl/worksheets/sheet1.xml', $this->sheet());
        $zip->close();

        $bytes = file_put_contents($path, file_get_contents($temp));
        @unlink($temp);
        return $bytes;
    }

    /** Stream to browser with correct Content-Type. */
    public function download(string $filename): void {
        $temp = tempnam(sys_get_temp_dir(), 'xlsx_');
        $this->writeToFile($temp);
        header('Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        header('Content-Disposition: attachment; filename="' . addslashes($filename) . '"');
        header('Content-Length: ' . filesize($temp));
        ob_end_clean();
        readfile($temp);
        @unlink($temp);
        exit;
    }

    // ---- Shared string table -----------------------------------------------
    private array $stringTable = [];
    private array $stringIndex = [];

    private function internString(string $s): int {
        if (!isset($this->stringIndex[$s])) {
            $this->stringIndex[$s] = count($this->stringTable);
            $this->stringTable[]   = $s;
        }
        return $this->stringIndex[$s];
    }

    // ---- XML generators ----------------------------------------------------
    private function sharedStrings(): string {
        // First pass: intern all string cells
        foreach ($this->headers as $h) $this->internString((string)$h);
        foreach ($this->rows as $row) {
            foreach ($row as $i => $v) {
                if (($this->types[$i] ?? 'string') === 'string') {
                    $this->internString((string)$v);
                }
            }
        }
        $count = count($this->stringTable);
        $xml   = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
               . '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
               . ' count="' . $count . '" uniqueCount="' . $count . '">';
        foreach ($this->stringTable as $s) {
            $xml .= '<si><t xml:space="preserve">' . htmlspecialchars($s, ENT_XML1, 'UTF-8') . '</t></si>';
        }
        return $xml . '</sst>';
    }

    private function sheet(): string {
        $colCount = count($this->headers);
        $lastCol  = self::colLetter($colCount - 1);
        $xml      = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                  . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
                  . '<sheetData>';

        // Header row (row 1) — all strings, bold style (s="1")
        $xml .= '<row r="1">';
        foreach ($this->headers as $ci => $h) {
            $col  = self::colLetter($ci);
            $sIdx = $this->internString((string)$h);
            $xml .= '<c r="' . $col . '1" t="s" s="1"><v>' . $sIdx . '</v></c>';
        }
        $xml .= '</row>';

        // Data rows
        foreach ($this->rows as $ri => $row) {
            $rowNum = $ri + 2;
            $xml   .= '<row r="' . $rowNum . '">';
            foreach ($row as $ci => $val) {
                $col  = self::colLetter($ci);
                $type = $this->types[$ci] ?? 'string';
                if ($type === 'number') {
                    $xml .= '<c r="' . $col . $rowNum . '"><v>' . (is_numeric($val) ? $val : 0) . '</v></c>';
                } elseif ($type === 'date' && $val) {
                    // Store as ISO string — simplest cross-tool compatible approach
                    $sIdx = $this->internString((string)$val);
                    $xml .= '<c r="' . $col . $rowNum . '" t="s"><v>' . $sIdx . '</v></c>';
                } else {
                    $sIdx = $this->internString((string)($val ?? ''));
                    $xml .= '<c r="' . $col . $rowNum . '" t="s"><v>' . $sIdx . '</v></c>';
                }
            }
            $xml .= '</row>';
        }

        $xml .= '</sheetData>'
              . '<autoFilter ref="A1:' . $lastCol . '1"/>'
              . '</worksheet>';
        return $xml;
    }

    private function styles(): string {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
             . '<fonts count="2">'
             .   '<font><sz val="11"/><name val="Calibri"/></font>'
             .   '<font><b/><sz val="11"/><name val="Calibri"/></font>'
             . '</fonts>'
             . '<fills count="2">'
             .   '<fill><patternFill patternType="none"/></fill>'
             .   '<fill><patternFill patternType="gray125"/></fill>'
             . '</fills>'
             . '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
             . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
             . '<cellXfs count="2">'
             .   '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
             .   '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0"/>'
             . '</cellXfs>'
             . '</styleSheet>';
    }

    private function workbook(): string {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
             .  ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
             . '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>'
             . '</workbook>';
    }

    private function workbookRels(): string {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
             . '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
             . '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
             . '</Relationships>';
    }

    private function rootRels(): string {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
             . '</Relationships>';
    }

    private function contentTypes(): string {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
             . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
             . '<Default Extension="xml"  ContentType="application/xml"/>'
             . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
             . '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
             . '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>'
             . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
             . '</Types>';
    }

    private static function colLetter(int $index): string {
        $letter = '';
        for ($n = $index; $n >= 0; $n = intdiv($n, 26) - 1) {
            $letter = chr(65 + ($n % 26)) . $letter;
        }
        return $letter;
    }
}
