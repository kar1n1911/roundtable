use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ObjectMeta {
    pub kind: String,
    pub name: String,
    pub generation: u64,
    pub resource_version: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApiResource<Spec, Status> {
    pub meta: ObjectMeta,
    pub spec: Spec,
    pub status: Status,
}

impl<S, T> ApiResource<S, T> {
    pub(crate) fn new(kind: &str, name: &str, spec: S, status: T) -> Self {
        Self {
            meta: ObjectMeta {
                kind: kind.into(),
                name: name.into(),
                generation: 1,
                resource_version: 1,
            },
            spec,
            status,
        }
    }
    pub(crate) fn update(&mut self) -> &mut T {
        self.meta.resource_version += 1;
        &mut self.status
    }
}
