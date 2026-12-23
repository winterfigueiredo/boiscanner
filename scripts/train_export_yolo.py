"""
BoiScanner — Script de treino e exportação YOLO11n -> ONNX para navegador (onnxruntime-web).

Uso rápido (Google Colab com GPU T4 ou máquina local):
    pip install ultralytics onnx onnxslim
    python scripts/train_export_yolo.py --data ./dataset/data.yaml --epochs 80 --imgsz 640

O arquivo final `best.onnx` pode ser carregado diretamente na aba "Modelo IA" do BoiScanner
ou colocado em `public/models/boiscanner.onnx`.
"""

import argparse
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Treina YOLO11n para bezerro/vaca/boi e exporta para ONNX.")
    parser.add_argument("--data", required=True, help="Caminho para o arquivo data.yaml do dataset YOLO.")
    parser.add_argument("--model", default="yolo11n.pt", help="Modelo base (yolo11n.pt ou yolov8n.pt).")
    parser.add_argument("--epochs", type=int, default=80, help="Número de épocas de treino.")
    parser.add_argument("--imgsz", type=int, default=640, help="Resolução de entrada (640 ou 416 para celulares mais simples).")
    parser.add_argument("--batch", type=int, default=16, help="Tamanho do batch.")
    parser.add_argument("--name", default="boiscanner_v1", help="Nome do experimento.")
    args = parser.parse_args()

    from ultralytics import YOLO

    print(f"[BoiScanner] Carregando modelo base: {args.model}")
    model = YOLO(args.model)

    print(f"[BoiScanner] Iniciando treino com dataset: {args.data}")
    results = model.train(
        data=args.data,
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        name=args.name,
        patience=20,
        hsv_h=0.015,
        hsv_s=0.6,
        hsv_v=0.5,  # Ajuda com sol forte e sombra no curral/pasto
        degrees=10.0,
        scale=0.5,
        fliplr=0.5,
    )

    best_pt = Path(results.save_dir) / "weights" / "best.pt"
    print(f"[BoiScanner] Exportando {best_pt} para ONNX compatível com onnxruntime-web...")

    best_model = YOLO(str(best_pt))
    exported_path = best_model.export(
        format="onnx",
        imgsz=args.imgsz,
        opset=12,
        simplify=True,
        dynamic=False,  # Shape fixo [1, 3, H, W] para máxima performance em WebGPU/WASM
        nms=False,      # NMS feito em TypeScript no BoiScanner para total controle por classe
    )

    print(f"[BoiScanner] Pronto! Modelo ONNX gerado em: {exported_path}")
    print("[BoiScanner] Carregue este arquivo na aba 'Modelo IA' do app ou salve em public/models/boiscanner.onnx.")


if __name__ == "__main__":
    main()
