use crate::{Context, Result, bail, ensure};
use rt_protocol::StudyMaterial;
use std::{io::Read, path::Path};
const MAX: usize = 6 * 1024 * 1024;
pub fn read_material(path: &Path) -> Result<StudyMaterial> {
    ensure!(path.is_file() && path.metadata()?.len() <= MAX as u64, "文件超过 6 MiB 或无效");
    let mut bytes = vec![];
    std::fs::File::open(path)?.take(MAX as u64 + 1).read_to_end(&mut bytes)?;
    ensure!(bytes.len() <= MAX, "文件过大");
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    let text = if name.to_lowercase().ends_with(".docx") {
        extract_docx(&bytes)?
    } else {
        String::from_utf8(bytes)?
    };
    ensure!(!text.contains('\0'), "非纯文本");
    let (text, clipped) = clip(&text);
    Ok(StudyMaterial { name, text, clipped })
}
pub fn clip(text: &str) -> (String, bool) {
    let count = text.chars().count();
    if count <= 16000 {
        return (text.into(), false);
    }
    (text.chars().take(9600).chain(text.chars().skip(count - 6400)).collect(), true)
}
fn number(bytes: &[u8], offset: usize, width: usize) -> Result<usize> {
    let data = bytes.get(offset..offset + width).context("ZIP 字段缺失")?;
    Ok(data.iter().rev().fold(0, |total, byte| total * 256 + usize::from(*byte)))
}
pub fn extract_docx(bytes: &[u8]) -> Result<String> {
    ensure!(bytes.len() <= MAX, "文件过大");
    let end = bytes.windows(4).rposition(|window| window == b"PK\x05\x06").context("无效 ZIP")?;
    let mut entry = number(bytes, end + 16, 4)?;
    for _ in 0..number(bytes, end + 10, 2)? {
        ensure!(bytes.get(entry..entry + 4) == Some(b"PK\x01\x02"), "目录损坏");
        let name_end = entry + 46 + number(bytes, entry + 28, 2)?;
        if bytes.get(entry + 46..name_end) == Some(b"word/document.xml") {
            return read_xml(bytes, entry);
        }
        entry = name_end + number(bytes, entry + 30, 2)? + number(bytes, entry + 32, 2)?;
    }
    bail!("缺少文档正文")
}
fn read_xml(bytes: &[u8], entry: usize) -> Result<String> {
    let local = number(bytes, entry + 42, 4)?;
    let start = local + 30 + number(bytes, local + 26, 2)? + number(bytes, local + 28, 2)?;
    let data = bytes.get(start..start + number(bytes, entry + 20, 4)?).context("正文损坏")?;
    let mut xml = String::new();
    match number(bytes, entry + 10, 2)? {
        0 => xml = std::str::from_utf8(data)?.into(),
        8 => {
            flate2::read::DeflateDecoder::new(data).take(4 * MAX as u64 + 1).read_to_string(&mut xml)?;
        }
        _ => bail!("不支持的压缩格式"),
    }
    ensure!(xml.len() <= 4 * MAX, "正文过大");
    let mut text = String::new();
    for fragment in xml.split('<').skip(1) {
        let Some((tag, body)) = fragment.split_once('>') else { continue };
        match tag.split_whitespace().next() {
            Some("w:t") => text.push_str(
                &body
                    .replace("&lt;", "<")
                    .replace("&gt;", ">")
                    .replace("&quot;", "\"")
                    .replace("&apos;", "'")
                    .replace("&amp;", "&"),
            ),
            Some("/w:p" | "w:br/") => text.push('\n'),
            Some("w:tab/") => text.push('\t'),
            _ => {}
        }
    }
    Ok(text)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unicode_clip() {
        let (text, clipped) = clip(&format!("{}末", "中".repeat(17000)));
        assert!(clipped && text.ends_with('末'));
        assert_eq!(text.chars().count(), 16000);
    }
    #[test]
    fn compressed_document() {
        use std::io::Write;
        let mut encoder = flate2::write::DeflateEncoder::new(vec![], Default::default());
        encoder.write_all("<w:t xml:space='preserve'>甲&amp;乙</w:t>".as_bytes()).unwrap();
        let data = encoder.finish().unwrap();
        let mut zip = vec![0; 30];
        zip.extend(&data);
        let offset = zip.len();
        let mut entry = [0; 46];
        entry[..4].copy_from_slice(b"PK\x01\x02");
        entry[10] = 8;
        entry[20] = data.len() as u8;
        entry[28] = 17;
        zip.extend(entry);
        zip.extend(b"word/document.xml");
        let mut end = [0; 22];
        end[..4].copy_from_slice(b"PK\x05\x06");
        end[10] = 1;
        end[16] = offset as u8;
        zip.extend(end);
        assert_eq!(extract_docx(&zip).unwrap(), "甲&乙");
        assert!(extract_docx(&zip[..20]).is_err());
    }
}
