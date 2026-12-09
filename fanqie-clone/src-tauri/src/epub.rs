use std::io::Write;
use zip::write::SimpleFileOptions;

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

pub fn build_epub(
    path: &std::path::Path,
    title: &str,
    author: &str,
    chapters: &[(String, String)],
) -> std::io::Result<()> {
    let file = std::fs::File::create(path)?;
    let mut zip = zip::ZipWriter::new(file);
    let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    let deflated = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    zip.start_file("mimetype", stored)?;
    zip.write_all(b"application/epub+zip")?;

    zip.start_file("META-INF/container.xml", deflated)?;
    zip.write_all(
        br#"<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#,
    )?;

    let mut manifest = String::new();
    let mut spine = String::new();
    let mut nav_items = String::new();
    for (i, (ch_title, _)) in chapters.iter().enumerate() {
        let n = i + 1;
        manifest.push_str(&format!(
            r#"<item id="c{n}" href="chapter_{n}.xhtml" media-type="application/xhtml+xml"/>"#
        ));
        spine.push_str(&format!(r#"<itemref idref="c{n}"/>"#));
        nav_items.push_str(&format!(
            r#"<li><a href="chapter_{n}.xhtml">{t}</a></li>"#,
            t = esc(ch_title)
        ));
    }

    let opf = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">fanqie-clone-{id}</dc:identifier><dc:title>{title}</dc:title><dc:language>zh-CN</dc:language><dc:creator>{author}</dc:creator></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml"/>{manifest}</manifest><spine>{spine}</spine></package>"#,
        id = now_id(),
        title = esc(title),
        author = esc(author),
    );
    zip.start_file("OEBPS/content.opf", deflated)?;
    zip.write_all(opf.as_bytes())?;

    let nav = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc" id="toc"><h1>目录</h1><ol>{nav_items}</ol></nav></body></html>"#
    );
    zip.start_file("OEBPS/nav.xhtml", deflated)?;
    zip.write_all(nav.as_bytes())?;

    for (i, (ch_title, content)) in chapters.iter().enumerate() {
        let mut body = String::new();
        for line in content.lines() {
            let t = line.trim();
            if t.is_empty() {
                continue;
            }
            body.push_str(&format!("<p>{}</p>", esc(t)));
        }
        let xhtml = format!(
            r#"<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>{title}</title><style>body{{font-family:serif;line-height:1.7;}}h1{{font-size:1.2em;}}</style></head><body><h1>{title}</h1>{body}</body></html>"#,
            title = esc(ch_title),
        );
        zip.start_file(format!("OEBPS/chapter_{}.xhtml", i + 1), deflated)?;
        zip.write_all(xhtml.as_bytes())?;
    }

    zip.finish()?;
    Ok(())
}

fn now_id() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}
