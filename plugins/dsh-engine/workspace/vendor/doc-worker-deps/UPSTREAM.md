# Document worker dependencies

These two packages ship as runtime subsets. Upstream attribution follows below. The original license texts accompany each package.

## mammoth 1.12.3

Michael Williamson <mike@zwobble.org>

https://github.com/mwilliamson/mammoth.js.git

[Original license](mammoth/LICENSE)

## adm-zip 0.6.1

Nasca Iacob <adm-zip@pm.me> (https://github.com/cthackers)

https://github.com/cthackers/adm-zip.git

[Original license](adm-zip/LICENSE)

## Local changes

The worker uses the pinned @xmldom/xmldom parser with XML MIME type and onError handling in mammoth/lib/xml/xmldom.js. The two runtime manifests omit publishing and development metadata. The upstream authors are credited above.
