FROM node:22-bookworm AS builder
RUN apt-get update && apt-get install -y --no-install-recommends cmake ninja-build g++ curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /build
COPY CMakeLists.txt coach.cpp ./
RUN curl -fsSL --retry 3 https://codeload.github.com/ggml-org/llama.cpp/tar.gz/refs/tags/b7932 | tar -xz \
 && cmake -S . -B out -G Ninja -DCMAKE_BUILD_TYPE=Release -DLLAMA_SOURCE_DIR=/build/llama.cpp-b7932 -DGGML_AVX2=OFF -DGGML_FMA=OFF -DGGML_F16C=OFF -DGGML_BMI2=OFF \
 && cmake --build out --target shift_coach -j 2 \
 && strip out/shift_coach
RUN curl -fsSL --retry 3 -o model.gguf https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/qwen2.5-0.5b-instruct-q4_k_m.gguf \
 && echo "74a4da8c9fdbcd15bd1f6d01d621410d31c6fc00986f5eb687824e7b93d7a9db  model.gguf" | sha256sum -c \
 && curl -fsSL --retry 3 -o qwen.LICENSE https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/9217f5db79a29953eb74d5343926648285ec7e67/LICENSE

FROM node:22-bookworm-slim
WORKDIR /app
COPY --from=builder /build/out/shift_coach /build/model.gguf /build/qwen.LICENSE ./
COPY --from=builder /build/llama.cpp-b7932/LICENSE ./llama.LICENSE
COPY coach.mjs render.mjs ./
USER node
CMD ["node", "render.mjs"]
