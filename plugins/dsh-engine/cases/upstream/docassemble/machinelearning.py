import os
import random
import re
import sys
from pathlib import Path
from typing import NamedTuple

class MachineLearningEntry(NamedTuple):
    independent: object
    dependent: object


class MachineLearner:
    def __init__(self, samples):
        self.samples = [MachineLearningEntry(row["input"],row["label"]) for row in samples]
        if len({type(s.dependent) for s in self.samples}) != 1 or len({s.dependent for s in self.samples}) < 2:
            raise ValueError("至少确认两个不同类别，标签须同一类型")
        self.fallback = False
        self.fit()


class SimpleTextMachineLearner(MachineLearner):
    def document(self, indep):
        from docassemble_pattern.vector import PORTER, Document
        if not isinstance(indep,str) or not indep.strip():
            raise ValueError('请提供非空文本')
        text = re.sub(r'[\n\r]+', r'  ', indep).lower()
        # 保留整词，并为无空格汉语提供相邻字对。
        pairs = [w[i:i+2] for w in re.findall('[一-鿿]{3,}', text) for i in range(len(w)-1)]
        doc = Document(' '.join([text,*pairs]), stemmer=PORTER)
        if not doc:
            raise ValueError('没有可分类的文本特征，请补充文字')
        return doc

    def _learner(self):
        from docassemble_pattern.vector import KNN
        return KNN()

    def fit(self):
        self.model = self._learner()
        for indep, depend in self.samples:
            self.model.train(self.document(indep), depend)

    def predict(self, indep):
        doc = self.document(indep)
        probs = dict(self.model.classify(doc, discrete=False).items())
        if not probs:
            single_result = self.model.classify(doc)
            if single_result is not None:
                probs[single_result] = 1.0
                self.fallback = True
        return probs


class SVMMachineLearner(SimpleTextMachineLearner):
    def _learner(self):
        dll = Path(sys.executable).parent / 'site/docassemble_pattern/vector/svm/windows/libsvm-3.22/libsvm.dll'
        if not dll.is_file():
            raise ValueError('缺少 LIBSVM DLL，请修复安装或继续手填')
        from docassemble_pattern.vector import SVM
        return SVM(extension='libsvm')


def process_independent_data(data):
    if not isinstance(data,dict) or not data:
        raise ValueError('随机森林需要非空对象')
    result = {}
    for key,val in data.items():
        pairs = val.items() if isinstance(val,dict) else [(None,val)]
        for subkey,v in pairs:
            col = key if subkey is None else key+'_'+subkey
            if col in result or not isinstance(v,(str,bool,int,float)):
                raise ValueError('对象字段名冲突或值类型无效')
            result[col] = v
    return result


class RandomForestMachineLearner(MachineLearner):
    def frame(self,data):
        import pandas as pd
        df = pd.DataFrame(data,columns=self.keys)
        for k in self.keys:
            if k in self.categories:
                df[k] = pd.Categorical(df[k], categories=self.categories[k])
            else:
                df[k] = pd.to_numeric(df[k],errors='raise').astype(float).fillna(0)
        out = pd.get_dummies(df,dummy_na=True)
        if not out.columns.is_unique:
            raise ValueError('分类列名冲突')
        return out

    def fit(self):
        from sklearn.ensemble import RandomForestClassifier
        data = [process_independent_data(x.independent) for x in self.samples]
        self.keys = sorted(set().union(*(r.keys() for r in data)))
        self.categories = {}
        for key in self.keys:
            values = {r[key] for r in data if key in r}
            if any(isinstance(v,str) for v in values):
                if not all(isinstance(v,str) for v in values):
                    raise ValueError('同字段不能混用数值和文本')
                self.categories[key] = sorted(values)
        if len(self.keys) + sum(map(len,self.categories.values())) > 2048:
            raise ValueError('对象特征过多，请精简分类字段')
        df = self.frame(data)
        self.columns = df.columns
        self.model = RandomForestClassifier(random_state=42,n_jobs=1)
        self.model.fit(df,[x.dependent for x in self.samples])

    def predict(self,indep):
        record = process_independent_data(indep)
        self.unknown = sorted(k for k,v in record.items() if k not in self.keys or k in self.categories and v not in self.categories[k])
        self.missing = sorted(set(self.keys) - record.keys())
        frame = self.frame([record]).reindex(columns=self.columns,fill_value=0)
        probabilities = self.model.predict_proba(frame)[0]
        return {label.item() if hasattr(label,'item') else label:float(p)
                for label,p in zip(self.model.classes_,probabilities,strict=True)}


def classify(data):
    for var in ('OMP_NUM_THREADS','OPENBLAS_NUM_THREADS','MKL_NUM_THREADS','LOKY_MAX_CPU_COUNT'):
        os.environ[var]='1'
    random.seed(42)
    algorithm = data['algorithm']
    cls = {'knn':SimpleTextMachineLearner,'svm':SVMMachineLearner,'rf':RandomForestMachineLearner}[algorithm]
    try:
        model = cls(data['samples'])
        # Pattern 直到首次分类才会训练 LIBSVM，显式训练也必须完成这一步。
        scores = model.predict(data.get('input',model.samples[0].independent))
    except (ImportError,OSError) as error:
        raise ValueError('本机分类组件缺失，请修复安装或继续手填') from error
    ranking = sorted(scores.items(), key=lambda p:p[1], reverse=True)
    details = dict(columns=list(model.columns), categories=model.categories,
                   unknown=model.unknown, missing=model.missing) if algorithm=='rf' else {}
    return dict(**details,topk=[dict(label=k,score=v) for k,v in ranking[:5]],
                prediction=ranking[0][0] if ranking else None,
                probability=ranking[0][1] if ranking else None,
                fallback=model.fallback, count=len(model.samples),holdout=0,seed=42 if algorithm=='rf' else None)

