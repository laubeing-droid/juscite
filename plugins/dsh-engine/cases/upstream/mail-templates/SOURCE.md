# 事务邮件模板

P14-W56 / A0523。response-schema 上游 response-schema/response-schema a3fcaaf5a08baf1fc1cbd1fca8898f11e1ec2e02，lib/response-schema_doc_web/mjml/templates/*.mjml.eex 全 18 件原样保留于 source，原 AGPL-3.0 许可见 LICENSE.txt。对外分发、联网部署前须按该许可履行相应源码提供等义务或另获许可。

build.cjs 读取原字段及版面，替换 EEx、远程标志与硬编码期限，编译为中文标题、纯文本字段与可选按钮。候补登记仅作来源与预览，发信入口拒绝该模板。草稿中冻结渲染结果。不能用标题替代业务审批或送达事实。

重建仅在空白构建目录复制 source、build.cjs、package.json、package-lock.json，依次执行 npm ci --ignore-scripts --no-audit --no-fund 与 node build.cjs，将 compiled.json 放回本目录。MJML 4.16.1 为构建依赖，运行时只读 compiled.json，禁止打包 node_modules。
