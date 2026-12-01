package com.local.jury;

import static org.junit.Assert.*;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class JuryDocumentsTest {
    private String sheet(String xml, java.nio.charset.Charset encoding) throws Exception {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            zip.write(xml.getBytes(encoding)); zip.closeEntry();
        }
        return JuryDocuments.extractOffice("test.xlsx", Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP));
    }
    @Test public void readsUnicodeInlineCells() throws Exception {
        String xml = "<worksheet xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main'><sheetData><row><c r='A1' t='inlineStr'><is><t>安卓中文 &amp; 123</t></is></c></row></sheetData></worksheet>";
        assertTrue(sheet(xml, StandardCharsets.UTF_8).contains("安卓中文 & 123"));
        assertTrue(sheet("<?xml version='1.0' encoding='UTF-16'?>" + xml, StandardCharsets.UTF_16).contains("安卓中文 & 123"));
    }
    @Test public void refusesExternalAndInternalDtd() throws Exception {
        for (String dtd : new String[] {"<!DOCTYPE worksheet SYSTEM 'file:///data/local/tmp/private'>", "<!DOCTYPE worksheet [<!ENTITY x 'bad'>]>"}) {
            for (java.nio.charset.Charset encoding : new java.nio.charset.Charset[] {StandardCharsets.UTF_8, StandardCharsets.UTF_16}) {
                try { sheet(dtd + "<worksheet/>", encoding); fail("DTD accepted"); }
                catch (Exception error) { assertTrue(error.getMessage(), error.getMessage().contains("DTD")); }
            }
        }
    }
    @Test public void rejectsUnsafeImageNames() throws Exception {
        try { JuryDocuments.imageFile(androidx.test.platform.app.InstrumentationRegistry.getInstrumentation().getTargetContext(), "../private", "png"); fail("unsafe path accepted"); }
        catch (Exception error) { assertTrue(error.getMessage().contains("图片引用")); }
    }
}
