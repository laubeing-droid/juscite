"""要素式民事起诉状案由白名单与字段映射表（供 generate_element_complaint 使用）。"""

from __future__ import annotations

from typing import Dict, List, Set, Tuple


def _id_map(*keys: str) -> Dict[str, str]:
    return {k: k for k in keys}


# 《通知》明确覆盖的 11 类案由白名单（用于警示语判断）
OFFICIAL_11: Set[str] = {
    "金融借款合同纠纷", "银行信用卡纠纷", "民间借贷纠纷", "保证保险合同纠纷",
    "买卖合同纠纷", "物业服务合同纠纷", "融资租赁合同纠纷", "证券虚假陈述责任纠纷",
    "机动车交通事故责任纠纷", "劳动争议纠纷", "离婚纠纷",
}

FIELD_MAPPINGS: Dict[str, Dict[str, str]] = {
    "金融借款": {
        "截止日期_年": "   年", "截止日期_月": "  月", "截止日期_日": "  日止",
        "尚欠本金": "尚欠本金          元", "欠利息": "欠利息     元",
        "欠复利": "复利   元", "欠罚息": "罚息(违约金)\n元",
        "利息计算方式": "计算方式：\n", "是否支付至清偿日": "是否请求支付至实际清偿之日止：是",
        "贷款合同签订日期": "合同编号", "贷款金额": "借款金额", "贷款期限": "借款期限",
        "贷款用途": "借款用途", "担保方式": "担保方式", "担保人": "担保人",
        "逾期起始日": "逾期起始日", "管辖约定": "管辖约定", "保全申请": "保全申请",
        "送达地址": "地址：\n", "电子送达方式": "短信",
    },
    "民间借贷": {
        **_id_map(
            "借款金额", "借款日期", "约定还款日", "尚欠本金", "利率约定",
            "欠付利息", "利息计算方式", "是否支付至清偿日", "担保方式",
            "担保人", "借款用途", "出借方式", "管辖约定", "保全申请",
        ),
        "截止日期": "截止计算日",
    },
    "买卖合同": _id_map(
        "合同签订日期", "货物名称规格", "合同总价", "已付款金额", "欠付货款",
        "交货日期", "是否已交货", "逾期付款起算日", "利率标准", "违约金约定",
        "是否支付至清偿日", "管辖约定",
    ),
    "建设工程": _id_map(
        "工程名称", "工程地点", "合同签订日期", "合同总价", "竣工验收日期",
        "已付款金额", "欠付工程款", "逾期利息起算日", "利率标准",
        "优先受偿权金额", "优先受偿权起算日", "实际施工人身份", "管辖约定",
    ),
    "劳动争议": _id_map(
        "用人单位名称", "劳动合同签订日期", "劳动合同期限", "岗位", "月工资",
        "欠薪金额", "欠薪期间", "解除日期", "解除原因", "仲裁裁决书号",
        "仲裁裁决日期", "管辖约定",
    ),
    "离婚": {
        **_id_map("结婚登记日期", "婚姻登记机关", "子女信息", "共同财产", "共同债务", "离婚原因", "管辖约定"),
        "marriage_date": "结婚登记日期", "children_info": "子女信息",
        "joint_property": "共同财产", "divorce_fault": "离婚原因",
        "monthly_support": "每月抚养费", "damage_amount": "损害赔偿金额",
    },
    "离婚后财产": {
        "divorce_date": "离婚日期", "divorce_method": "离婚方式",
        "omitted_property": "遗漏财产", "property_value": "财产价值",
        "compensation_amount": "折价补偿款", "transfer_amount": "转移金额",
        "transfer_date": "转移日期", "agreement_clause": "协议条款",
    },
    "抚养费": {
        "child_name": "子女姓名", "child_birthdate": "子女出生日期",
        "monthly_support": "月抚养费", "support_start_date": "抚养费起算日期",
        "arrears_months": "欠付月数", "arrears_amount": "欠付总额",
        "income_basis": "月收入基数", "income_percentage": "收入比例",
        "change_reason": "增减事由",
    },
    "变更抚养": {
        "child_name": "子女姓名", "child_age": "子女年龄",
        "current_custodian": "现直接抚养方", "change_reason": "变更事由",
        "actual_residence_start": "实际居住起始", "child_will": "子女意愿",
        "new_monthly_support": "变更后月抚养费", "visitation_frequency": "探望安排",
    },
    "分家析产": {
        "property_address": "房屋地址", "property_area": "建筑面积",
        "family_members": "家庭成员", "plaintiff_contribution": "原告出资/贡献",
        "property_value": "财产总价值", "plaintiff_share_ratio": "原告份额比例",
        "compensation_amount": "折价补偿款", "demolition_compensation": "拆迁补偿总额",
        "household_population": "安置人口数",
    },
    "房屋买卖": {
        "house_address": "房屋地址", "house_area": "建筑面积",
        "property_cert_no": "不动产权证号", "total_price": "合同总价",
        "paid_amount": "已付购房款", "contract_date": "合同签订日期",
        "delivery_date": "约定交付日期", "actual_delivery_date": "实际交付日期",
        "overdue_days": "逾期天数", "daily_penalty_rate": "日违约金率",
        "penalty_amount": "违约金金额", "breach_type": "违约类型",
        "lawyer_fee": "律师费",
    },
    "名誉权": {
        "infringement_platform": "侵权平台", "infringement_content": "侵权内容",
        "infringement_date": "侵权日期", "spread_scope": "传播范围",
        "apology_channel": "道歉渠道", "apology_duration": "道歉持续时间",
        "mental_damage_amount": "精神损害抚慰金", "lawyer_fee": "律师费",
        "platform_defendant": "是否追加平台被告",
    },
    "生命健康": {
        "injury_date": "受伤日期", "injury_description": "伤情描述",
        "disability_level": "伤残等级", "medical_fee": "医疗费",
        "lost_income": "误工费", "nursing_fee": "护理费",
        "nutrition_fee": "营养费", "transport_fee": "交通费",
        "hospitalization_allowance": "住院伙食补助费",
        "disability_compensation": "残疾赔偿金", "death_compensation": "死亡赔偿金",
        "funeral_fee": "丧葬费", "mental_damage_amount": "精神损害抚慰金",
        "fault_ratio": "被告过错比例", "admin_penalty_doc": "行政处罚决定书",
        "total_claim": "赔偿总额",
    },
}

_CAUSE_TO_MAPPING_KEY: List[Tuple[str, str]] = [
    ("金融借款", "金融借款"), ("银行信用卡", "金融借款"), ("民间借贷", "民间借贷"),
    ("买卖合同", "买卖合同"), ("房屋买卖", "房屋买卖"), ("建设工程", "建设工程"),
    ("劳动争议", "劳动争议"), ("离婚后财产", "离婚后财产"), ("离婚", "离婚"),
    ("抚养费", "抚养费"), ("变更抚养", "变更抚养"), ("分家析产", "分家析产"),
    ("名誉权", "名誉权"), ("生命权", "生命健康"), ("身体权", "生命健康"),
    ("健康权", "生命健康"), ("人身损害", "生命健康"),
]
