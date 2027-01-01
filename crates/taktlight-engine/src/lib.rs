pub mod audio;
pub mod engine;
pub mod frame;
pub mod fx;
pub mod midi;
pub mod mixer;
pub mod ofl;
pub mod protocol;
pub mod show;
pub mod state;
pub mod sync;
pub mod telemetry;

#[cfg(test)]
mod ts_bindings;

#[cfg(test)]
mod tests {
    #[test]
    fn workspace_compiles() {
        assert_eq!(2 + 2, 4);
    }
}
